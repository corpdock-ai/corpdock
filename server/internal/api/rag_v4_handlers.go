package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// ==================== 1. FULL KB SETTINGS UPDATE & DELETE ====================

func (s *Server) handleUpdateKB(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name                string   `json:"name"`
		Description         string   `json:"description"`
		KBType              string   `json:"kb_type"`
		AllowedDeptIDs      []string `json:"allowed_dept_ids"`
		ParserDriver        string   `json:"parser_driver"`
		EmbeddingDriver     string   `json:"embedding_driver"`
		EmbeddingModel      string   `json:"embedding_model"`
		ChunkSize           int      `json:"chunk_size"`
		ChunkOverlap        int      `json:"chunk_overlap"`
		RetrievalMode       string   `json:"retrieval_mode"`
		VectorWeight        float64  `json:"vector_weight"`
		KeywordWeight       float64  `json:"keyword_weight"`
		SimilarityThreshold float64  `json:"similarity_threshold"`
		RerankEnabled       bool     `json:"rerank_enabled"`
		MMREnabled          bool     `json:"mmr_enabled"`
		MMRLambda           float64  `json:"mmr_lambda"`
		FAQScoreBoost       float64  `json:"faq_score_boost"`
		ExternalDatasetID   string   `json:"external_dataset_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.ChunkSize < 100 {
		body.ChunkSize = 600
	}
	if body.ChunkOverlap < 0 {
		body.ChunkOverlap = 100
	}
	if body.RetrievalMode == "" {
		body.RetrievalMode = "hybrid"
	}
	if body.KBType == "" {
		body.KBType = "document"
	}
	if body.MMRLambda <= 0 || body.MMRLambda > 1 {
		body.MMRLambda = 0.7
	}
	if body.FAQScoreBoost < 1.0 {
		body.FAQScoreBoost = 1.25
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE knowledge_bases
		SET name=COALESCE(NULLIF($2,''), name),
		    description=$3, kb_type=$4, allowed_dept_ids=$5,
		    parser_driver=COALESCE(NULLIF($6,''), parser_driver),
		    embedding_driver=COALESCE(NULLIF($7,''), embedding_driver),
		    embedding_model=COALESCE(NULLIF($8,''), embedding_model),
		    chunk_size=$9, chunk_overlap=$10, retrieval_mode=$11,
		    vector_weight=$12, keyword_weight=$13, similarity_threshold=$14,
		    rerank_enabled=$15, mmr_enabled=$16, mmr_lambda=$17,
		    faq_score_boost=$18, external_dataset_id=$19
		WHERE id=$1
	`, id, body.Name, body.Description, body.KBType, body.AllowedDeptIDs,
		body.ParserDriver, body.EmbeddingDriver, body.EmbeddingModel,
		body.ChunkSize, body.ChunkOverlap, body.RetrievalMode,
		body.VectorWeight, body.KeywordWeight, body.SimilarityThreshold,
		body.RerankEnabled, body.MMREnabled, body.MMRLambda,
		body.FAQScoreBoost, body.ExternalDatasetID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_kb_settings", "knowledge_base", id, map[string]any{
		"chunk_size": body.ChunkSize, "retrieval_mode": body.RetrievalMode, "rerank": body.RerankEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteKB(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := s.store.Pool.Exec(r.Context(), `DELETE FROM knowledge_bases WHERE id=$1`, id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_kb", "knowledge_base", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// ==================== 2. DOCUMENTS & CHUNKS MANAGEMENT ====================

func (s *Server) handleListKBDocs(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT d.id, d.kb_id, d.filename, COALESCE(d.doc_type,'document'), d.parser_used,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id) AS chunk_cnt,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id AND c.embedding IS NOT NULL) AS vec_cnt,
		       COALESCE(d.char_count, length(d.raw_markdown)), COALESCE(d.summary,''), COALESCE(d.headings,'[]'::jsonb),
		       COALESCE(d.tags,'{}'), COALESCE(d.source_url,''), COALESCE(d.custom_separator,''),
		       COALESCE(d.object_key,''), COALESCE(d.object_size,0), COALESCE(d.storage_provider,''),
		       d.status, d.created_at
		FROM kb_documents d
		WHERE d.kb_id=$1
		ORDER BY d.created_at DESC
	`, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, kID, fn, dt, parser, sum, srcURL, customSep, objKey, objProv, st string
		var cCnt, vCnt, chars int
		var objSize int64
		var hRaw json.RawMessage
		var tags []string
		var ts time.Time
		if rows.Scan(&id, &kID, &fn, &dt, &parser, &cCnt, &vCnt, &chars, &sum, &hRaw, &tags, &srcURL, &customSep, &objKey, &objSize, &objProv, &st, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "kb_id": kID, "filename": fn, "doc_type": dt, "parser_used": parser,
				"chunk_count": cCnt, "vector_count": vCnt, "char_count": chars,
				"summary": sum, "headings": hRaw, "tags": nonNilSlice(tags),
				"source_url": srcURL, "custom_separator": customSep,
				"object_key": objKey, "object_size": objSize, "storage_provider": objProv,
				"status": st, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDeleteKBDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	docID := r.PathValue("docId")
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_kb_doc", "kb_document", docID, map[string]any{"kb_id": kbID})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": docID})
}

func (s *Server) handleListDocChunks(w http.ResponseWriter, r *http.Request) {
	docID := r.PathValue("docId")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, doc_id, chunk_index, COALESCE(heading_path,''), content,
		       (embedding IS NOT NULL) AS has_vector, COALESCE(metadata,'{}'::jsonb), enabled, created_at
		FROM kb_chunks
		WHERE doc_id=$1
		ORDER BY chunk_index ASC
	`, docID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, kID, dID, hp, content string
		var idx int
		var hasVec, enabled bool
		var meta json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &kID, &dID, &idx, &hp, &content, &hasVec, &meta, &enabled, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "kb_id": kID, "doc_id": dID, "chunk_index": idx,
				"heading_path": hp, "content": content, "char_count": len([]rune(content)),
				"has_vector": hasVec, "metadata": meta, "enabled": enabled, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleUpdateChunk(w http.ResponseWriter, r *http.Request) {
	chunkID := r.PathValue("chunkId")
	var body struct {
		Content string `json:"content"`
		Enabled *bool  `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	en := true
	if body.Enabled != nil {
		en = *body.Enabled
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	if err := pgk.UpdateChunkContent(r.Context(), chunkID, body.Content, en); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_kb_chunk", "kb_chunk", chunkID, map[string]any{"enabled": en})
	writeJSON(w, http.StatusOK, map[string]any{"id": chunkID, "status": "updated"})
}

func (s *Server) handleDeleteChunk(w http.ResponseWriter, r *http.Request) {
	chunkID := r.PathValue("chunkId")
	var docID string
	_ = s.store.Pool.QueryRow(r.Context(), `DELETE FROM kb_chunks WHERE id=$1 RETURNING doc_id`, chunkID).Scan(&docID)
	if docID != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1) WHERE id=$1`, docID)
	}
	s.audit(r.Context(), r, "delete_kb_chunk", "kb_chunk", chunkID, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": chunkID})
}

// ==================== 3. FAQ IMPORT & LIVE CHUNK DEBUGGER ====================

func (s *Server) handleImportFAQ(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	var body struct {
		Filename string            `json:"filename"`
		RawText  string            `json:"raw_text"`
		Pairs    []drivers.FAQPair `json:"pairs"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	pairs := body.Pairs
	if len(pairs) == 0 && strings.TrimSpace(body.RawText) != "" {
		pairs = drivers.ParseFAQText(body.RawText)
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	docID, cnt, err := pgk.ImportFAQ(r.Context(), kbID, body.Filename, pairs)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "import_kb_faq", "kb_document", docID, map[string]any{"kb_id": kbID, "count": cnt})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": docID, "kb_id": kbID, "count": cnt,
		"message": fmt.Sprintf("成功导入 %d 条企业 FAQ 问答并完成 1024 维向量化", cnt),
	})
}

// handleChunkPreview powers the WeKnora-style real-time chunking debugger (KBChunkingDebug).
func (s *Server) handleChunkPreview(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Filename     string `json:"filename"`
		Content      string `json:"content"`
		ChunkSize    int    `json:"chunk_size"`
		ChunkOverlap int    `json:"chunk_overlap"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Content) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content is required"})
		return
	}
	if body.Filename == "" {
		body.Filename = "示例文档.md"
	}
	chunks, headings, summary := drivers.ChunkMarkdownHeaderAware(body.Filename, body.Content, body.ChunkSize, body.ChunkOverlap)
	writeJSON(w, http.StatusOK, map[string]any{
		"chunks":   chunks,
		"headings": headings,
		"summary":  summary,
		"count":    len(chunks),
	})
}

// ==================== 4. GLOBAL RERANK & RAGFLOW PLUGINS ====================

func (s *Server) handleGetRAGPlugins(w http.ResponseWriter, r *http.Request) {
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	rDec, _ := s.vault.Decrypt(cfg.RerankAPIKeyEncrypted)
	rfDec, _ := s.vault.Decrypt(cfg.RAGFlowAPIKeyEncrypted)
	writeJSON(w, http.StatusOK, map[string]any{
		"rerank_enabled":             cfg.RerankEnabled,
		"rerank_base_url":            cfg.RerankBaseURL,
		"rerank_model":               cfg.RerankModel,
		"rerank_has_key":             rDec != "",
		"rerank_masked_key":          crypto.Mask(rDec),
		"ragflow_enabled":            cfg.RAGFlowEnabled,
		"ragflow_base_url":           cfg.RAGFlowBaseURL,
		"ragflow_has_key":            rfDec != "",
		"ragflow_masked_key":         crypto.Mask(rfDec),
		"ragflow_default_dataset_id": cfg.RAGFlowDefaultDataset,
	})
}

func (s *Server) handleUpdateRAGPlugins(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RerankEnabled         bool   `json:"rerank_enabled"`
		RerankBaseURL         string `json:"rerank_base_url"`
		RerankModel           string `json:"rerank_model"`
		RerankAPIKey          string `json:"rerank_api_key"`
		RAGFlowEnabled        bool   `json:"ragflow_enabled"`
		RAGFlowBaseURL        string `json:"ragflow_base_url"`
		RAGFlowAPIKey         string `json:"ragflow_api_key"`
		RAGFlowDefaultDataset string `json:"ragflow_default_dataset_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cur := pgk.LoadRAGPluginSettings(r.Context())
	cur.RerankEnabled = body.RerankEnabled
	if body.RerankBaseURL != "" {
		if err := security.ValidateServiceEndpointURL(body.RerankBaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		cur.RerankBaseURL = body.RerankBaseURL
	}
	if body.RerankModel != "" {
		cur.RerankModel = body.RerankModel
	}
	if body.RerankAPIKey != "" {
		cur.RerankAPIKeyEncrypted, _ = s.vault.Encrypt(body.RerankAPIKey)
	}
	cur.RAGFlowEnabled = body.RAGFlowEnabled
	if body.RAGFlowBaseURL != "" {
		if err := security.ValidateServiceEndpointURL(body.RAGFlowBaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		cur.RAGFlowBaseURL = body.RAGFlowBaseURL
	}
	if body.RAGFlowAPIKey != "" {
		cur.RAGFlowAPIKeyEncrypted, _ = s.vault.Encrypt(body.RAGFlowAPIKey)
	}
	cur.RAGFlowDefaultDataset = body.RAGFlowDefaultDataset

	b, _ := json.Marshal(cur)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('rag_plugins', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_rag_plugins", "system_settings", "rag_plugins", map[string]any{
		"rerank_enabled": cur.RerankEnabled, "ragflow_enabled": cur.RAGFlowEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved"})
}

func (s *Server) handleTestRerank(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BaseURL string `json:"rerank_base_url"`
		Model   string `json:"rerank_model"`
		APIKey  string `json:"rerank_api_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	url := body.BaseURL
	if url == "" {
		url = cfg.RerankBaseURL
	}
	modelName := body.Model
	if modelName == "" {
		modelName = cfg.RerankModel
	}
	key := body.APIKey
	if key == "" {
		key, _ = s.vault.Decrypt(cfg.RerankAPIKeyEncrypted)
	}
	if key == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "请先填入 Rerank API Key"})
		return
	}
	if err := security.ValidateServiceEndpointURL(url); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	reranker := &drivers.ExternalReranker{BaseURL: url, APIKey: key, Model: modelName}
	start := time.Now()
	res, err := reranker.Rerank(r.Context(), "北京出差住宿标准", []drivers.RankedHit{
		{ChunkID: "t1", Content: "一线城市北上广深出差住宿上限 550 元/晚"},
		{ChunkID: "t2", Content: "办公室 WiFi 密码请找 IT 申请"},
	}, 2)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "latency_ms": time.Since(start).Milliseconds(),
		"top_score": res[0].RerankScore, "message": fmt.Sprintf("Rerank 连通成功，首条相关分 %.3f", res[0].RerankScore),
	})
}

func (s *Server) handleTestRAGFlow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BaseURL string `json:"ragflow_base_url"`
		APIKey  string `json:"ragflow_api_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	url := body.BaseURL
	if url == "" {
		url = cfg.RAGFlowBaseURL
	}
	key := body.APIKey
	if key == "" {
		key, _ = s.vault.Decrypt(cfg.RAGFlowAPIKeyEncrypted)
	}
	if key == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "请先填入 RAGFlow API Key", "datasets": []any{}})
		return
	}
	if err := security.ValidateServiceEndpointURL(url); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "datasets": []any{}})
		return
	}
	ds, err := drivers.NewRAGFlowClient(url, key).ListDatasets(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "datasets": []any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "datasets": ds, "count": len(ds),
		"message": fmt.Sprintf("RAGFlow 连接成功，发现 %d 个知识库 Dataset", len(ds)),
	})
}
