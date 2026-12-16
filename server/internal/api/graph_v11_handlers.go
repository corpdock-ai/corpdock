package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== v1.1.0 KNOWLEDGE GRAPH (WEKNORA LLM + 2-HOP GRAPHRAG + LIGHTRAG) ====================

func (s *Server) handleExtractKBGraphV11(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_base", kbID, map[string]any{"action": "extract_kb_graph_v11"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权对该知识库执行图谱抽取"})
		return
	}
	var body struct {
		Mode               string `json:"mode"` // llm | rule | lightrag
		CustomInstructions string `json:"custom_instructions"`
		Async              bool   `json:"async"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	mode := strings.TrimSpace(body.Mode)
	if body.Async {
		p := PrincipalFromContext(r.Context())
		job, attached, err := s.startOrAttachAsyncJob(r.Context(), "graph_extract", kbID, p.DisplayName, "queued", "已在后台启动知识图谱抽取任务（刷新页面不影响执行）...")
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if !attached {
			go func(jobID, targetKB, reqMode, customInst string) {
				defer s.recoverAsyncJob(jobID, "graph_extract")
				bgCtx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
				defer cancel()
				res, runErr := pgk.ExtractKBGraphV11WithProgress(bgCtx, targetKB, reqMode, customInst, func(pct int, stage, msg string) {
					s.updateAsyncJobProgress(jobID, pct, stage, msg)
				})
				s.finishAsyncJob(jobID, res, runErr)
			}(job.ID, kbID, mode, body.CustomInstructions)
		}
		writeJSON(w, http.StatusAccepted, map[string]any{
			"async":    true,
			"attached": attached,
			"job":      job,
		})
		return
	}
	res, err := pgk.ExtractKBGraphV11(r.Context(), kbID, mode, body.CustomInstructions)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "extract_kb_graph_v11", "knowledge_base", kbID, map[string]any{
		"mode": res.ModeUsed, "entities": res.EntitiesCount, "relations": res.RelationsCount, "duration_ms": res.DurationMs,
	})
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleGetKBGraphExtractStatus(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库图谱状态"})
		return
	}
	job, ok := s.getLatestAsyncJob(r.Context(), "graph_extract", kbID)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"running": false, "job": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"running": job.Status == "running" || job.Status == "queued",
		"job":     job,
	})
}

func (s *Server) handleGetKBGraphV11(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库图谱"})
		return
	}
	entities := make([]drivers.KGEntityV11, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, COALESCE(doc_id,''), name, entity_type, description,
		       COALESCE(aliases,'{}'), COALESCE(weight,1.0), COALESCE(source_chunk_ids,'{}'), COALESCE(extraction_mode,'rule')
		FROM kb_entities WHERE kb_id=$1 ORDER BY weight DESC, entity_type ASC, name ASC LIMIT 400
	`, kbID); err == nil {
		for rows.Next() {
			var e drivers.KGEntityV11
			if rows.Scan(&e.ID, &e.KBID, &e.DocID, &e.Name, &e.EntityType, &e.Description, &e.Aliases, &e.Weight, &e.SourceChunkIDs, &e.ExtractionMode) == nil {
				entities = append(entities, e)
			}
		}
		rows.Close()
	}

	relations := make([]drivers.KGRelationV11, 0)
	deg := map[string]int{}
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, COALESCE(doc_id,''), source_entity, relation, target_entity, evidence,
		       COALESCE(weight,1.0), COALESCE(source_chunk_ids,'{}'), COALESCE(extraction_mode,'rule')
		FROM kb_relations WHERE kb_id=$1 ORDER BY weight DESC, created_at DESC LIMIT 600
	`, kbID); err == nil {
		for rows.Next() {
			var rel drivers.KGRelationV11
			if rows.Scan(&rel.ID, &rel.KBID, &rel.DocID, &rel.SourceEntity, &rel.Relation, &rel.TargetEntity, &rel.Evidence, &rel.Weight, &rel.SourceChunkIDs, &rel.ExtractionMode) == nil {
				relations = append(relations, rel)
				deg[strings.ToLower(rel.SourceEntity)]++
				deg[strings.ToLower(rel.TargetEntity)]++
			}
		}
		rows.Close()
	}
	typeCounts := map[string]int{}
	for i := range entities {
		entities[i].Degree = deg[strings.ToLower(entities[i].Name)]
		typeCounts[entities[i].EntityType]++
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"kb_id":           kbID,
		"entities":        entities,
		"relations":       relations,
		"entities_count":  len(entities),
		"relations_count": len(relations),
		"type_counts":     typeCounts,
	})
}

func (s *Server) handleCreateKBEntity(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库图谱实体"})
		return
	}
	var body struct {
		Name        string   `json:"name"`
		EntityType  string   `json:"entity_type"`
		Description string   `json:"description"`
		Aliases     []string `json:"aliases"`
		Weight      float64  `json:"weight"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "实体名称不能为空"})
		return
	}
	if body.EntityType == "" {
		body.EntityType = "concept"
	}
	if body.Weight <= 0 {
		body.Weight = 1.0
	}
	id := "ent-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_entities (id, kb_id, doc_id, name, entity_type, description, aliases, weight, extraction_mode)
		VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,'manual')
	`, id, kbID, strings.TrimSpace(body.Name), body.EntityType, strings.TrimSpace(body.Description), nonNilSlice(body.Aliases), body.Weight)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": strings.TrimSpace(body.Name)})
}

func (s *Server) handleUpdateKBEntity(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库图谱实体"})
		return
	}
	entID := r.PathValue("entId")
	var body struct {
		Name        string   `json:"name"`
		EntityType  string   `json:"entity_type"`
		Description string   `json:"description"`
		Aliases     []string `json:"aliases"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE kb_entities
		SET name=COALESCE(NULLIF($3,''), name),
		    entity_type=COALESCE(NULLIF($4,''), entity_type),
		    description=$5,
		    aliases=$6
		WHERE id=$1 AND kb_id=$2
	`, entID, kbID, strings.TrimSpace(body.Name), body.EntityType, strings.TrimSpace(body.Description), nonNilSlice(body.Aliases))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": entID, "status": "updated"})
}

func (s *Server) handleDeleteKBEntity(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库图谱实体"})
		return
	}
	entID := r.PathValue("entId")
	var name string
	_ = s.store.Pool.QueryRow(r.Context(), `DELETE FROM kb_entities WHERE id=$1 AND kb_id=$2 RETURNING name`, entID, kbID).Scan(&name)
	if name != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM kb_relations WHERE kb_id=$1 AND (lower(source_entity)=lower($2) OR lower(target_entity)=lower($2))`, kbID, name)
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": entID})
}

func (s *Server) handleCreateKBRelation(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库图谱关系"})
		return
	}
	var body struct {
		SourceEntity string  `json:"source_entity"`
		Relation     string  `json:"relation"`
		TargetEntity string  `json:"target_entity"`
		Evidence     string  `json:"evidence"`
		Weight       float64 `json:"weight"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.SourceEntity) == "" || strings.TrimSpace(body.TargetEntity) == "" || strings.TrimSpace(body.Relation) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "源实体、关系名、目标实体均不能为空"})
		return
	}
	if body.Weight <= 0 {
		body.Weight = 1.0
	}
	id := "rel-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_relations (id, kb_id, doc_id, source_entity, relation, target_entity, evidence, weight, extraction_mode)
		VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,'manual')
	`, id, kbID, strings.TrimSpace(body.SourceEntity), strings.TrimSpace(body.Relation), strings.TrimSpace(body.TargetEntity), strings.TrimSpace(body.Evidence), body.Weight)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) handleDeleteKBRelation(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库图谱关系"})
		return
	}
	relID := r.PathValue("relId")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM kb_relations WHERE id=$1 AND kb_id=$2`, relID, kbID)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": relID})
}

func (s *Server) handleQueryKBGraph(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	var body struct {
		Query   string   `json:"query"`
		DeptIDs []string `json:"user_dept_ids"`
		MaxHops int      `json:"max_hops"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Query) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "query is required"})
		return
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	kbIDs := []string{}
	if kbID != "" && kbID != "all" {
		if !s.canAccessKB(r.Context(), kbID) {
			s.audit(r.Context(), r, "rbac_denied", "knowledge_base", kbID, map[string]any{"action": "query_kb_graph"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权检索该知识库图谱"})
			return
		}
		kbIDs = []string{kbID}
	}
	p := PrincipalFromContext(r.Context())
	enforcedReq, spoofed := enforceSearchRBAC(p, drivers.AdvancedSearchRequest{UserDeptIDs: body.DeptIDs})
	if spoofed {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_graph", kbID, map[string]any{
			"reason":             "spoofed_user_dept_ids",
			"requested_dept_ids": body.DeptIDs,
			"enforced_dept_ids":  enforcedReq.UserDeptIDs,
		})
	}
	res, err := pgk.QueryGraph2Hop(r.Context(), body.Query, enforcedReq.UserDeptIDs, kbIDs, body.MaxHops)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleGetGraphPlugins(w http.ResponseWriter, r *http.Request) {
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	cfg := pgk.LoadGraphPluginSettings(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"default_mode":        cfg.DefaultMode,
		"graphrag_auto_fuse":  cfg.GraphRAGAutoFuse,
		"max_hops":            cfg.MaxHops,
		"lightrag_enabled":    cfg.LightRAGEnabled,
		"lightrag_base_url":   cfg.LightRAGBaseURL,
		"has_lightrag_key":    cfg.LightRAGAPIKeyEnc != "",
		"lightrag_query_mode": cfg.LightRAGQueryMode,
	})
}

func (s *Server) handleUpdateGraphPlugins(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DefaultMode       string `json:"default_mode"`
		GraphRAGAutoFuse  bool   `json:"graphrag_auto_fuse"`
		MaxHops           int    `json:"max_hops"`
		LightRAGEnabled   bool   `json:"lightrag_enabled"`
		LightRAGBaseURL   string `json:"lightrag_base_url"`
		LightRAGAPIKey    string `json:"lightrag_api_key"`
		LightRAGQueryMode string `json:"lightrag_query_mode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	prev := pgk.LoadGraphPluginSettings(r.Context())
	next := drivers.GraphPluginSettings{
		DefaultMode:       body.DefaultMode,
		GraphRAGAutoFuse:  body.GraphRAGAutoFuse,
		MaxHops:           body.MaxHops,
		LightRAGEnabled:   body.LightRAGEnabled,
		LightRAGBaseURL:   strings.TrimSpace(body.LightRAGBaseURL),
		LightRAGAPIKeyEnc: prev.LightRAGAPIKeyEnc,
		LightRAGQueryMode: body.LightRAGQueryMode,
	}
	if next.LightRAGBaseURL != "" {
		if err := security.ValidateServiceEndpointURL(next.LightRAGBaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if next.DefaultMode == "" {
		next.DefaultMode = "llm"
	}
	if next.MaxHops <= 0 || next.MaxHops > 3 {
		next.MaxHops = 2
	}
	if strings.TrimSpace(body.LightRAGAPIKey) != "" {
		if enc, err := s.vault.Encrypt(strings.TrimSpace(body.LightRAGAPIKey)); err == nil {
			next.LightRAGAPIKeyEnc = enc
		}
	}
	raw, _ := json.Marshal(next)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('graph_plugins', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(raw))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_graph_plugins", "system_settings", "graph_plugins", map[string]any{
		"default_mode": next.DefaultMode, "lightrag_enabled": next.LightRAGEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved"})
}

func (s *Server) handleTestLightRAG(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BaseURL string `json:"base_url"`
		APIKey  string `json:"api_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	prev := pgk.LoadGraphPluginSettings(r.Context())
	reqURL := strings.TrimSpace(body.BaseURL)
	savedURL := strings.TrimSpace(prev.LightRAGBaseURL)
	baseURL := reqURL
	if baseURL == "" {
		baseURL = savedURL
	}
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "base_url": baseURL, "error": err.Error(),
		})
		return
	}
	apiKey := strings.TrimSpace(body.APIKey)
	if apiKey == "" && prev.LightRAGAPIKeyEnc != "" && (reqURL == "" || strings.TrimRight(reqURL, "/") == strings.TrimRight(savedURL, "/")) {
		apiKey, _ = s.vault.Decrypt(prev.LightRAGAPIKeyEnc)
	}
	start := time.Now()
	info, err := drivers.NewLightRAGClient(baseURL, apiKey).HealthCheck(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "base_url": baseURL, "latency_ms": time.Since(start).Milliseconds(), "error": err.Error(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "base_url": baseURL, "latency_ms": time.Since(start).Milliseconds(), "info": info,
	})
}
