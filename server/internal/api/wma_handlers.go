package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT s.id, COALESCE(s.agent_id,''), COALESCE(a.name,''), COALESCE(s.user_id,''), s.channel, s.title, s.status,
		       COALESCE(s.pinned,FALSE), COALESCE(s.parent_session_id,''), COALESCE(s.permission_mode,'default_safe'),
		       s.created_at, s.updated_at
		FROM sessions s
		LEFT JOIN agents a ON a.id = s.agent_id
		ORDER BY COALESCE(s.pinned,FALSE) DESC, s.updated_at DESC LIMIT 80
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, aid, aname, uid, ch, title, status, parentID, perm string
		var pinned bool
		var created, updated time.Time
		if rows.Scan(&id, &aid, &aname, &uid, &ch, &title, &status, &pinned, &parentID, &perm, &created, &updated) == nil {
			items = append(items, map[string]any{
				"id": id, "agent_id": aid, "agent_name": aname, "user_id": uid,
				"channel": ch, "title": title, "status": status, "pinned": pinned,
				"parent_session_id": parentID, "permission_mode": perm,
				"created_at": created, "updated_at": updated,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleSessionEvents(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, seq, event_type, content, metadata, created_at
		FROM session_events WHERE session_id=$1 ORDER BY seq ASC
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, etype, content string
		var seq int
		var meta json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &seq, &etype, &content, &meta, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "seq": seq, "type": etype, "content": content, "metadata": meta, "timestamp": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": sid, "items": items})
}

func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT a.id, a.slug, a.name, a.avatar, a.avatar_color, a.description, a.welcome_message, a.starter_prompts,
		       COALESCE(a.model_provider_id,''), COALESCE(m.name, m.model_id, '默认模型'), a.system_prompt, a.skill_ids,
		       a.connector_ids, a.kb_ids, a.channels, a.sandbox_enabled, a.network_policy, a.version,
		       a.publish_scope, a.access_config, a.allowed_dept_ids, a.enabled, a.updated_at,
		       (SELECT COUNT(*) FROM sessions s WHERE s.agent_id = a.id) AS session_count
		FROM agents a
		LEFT JOIN model_providers m ON m.id = a.model_provider_id
		ORDER BY a.created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, avatar, color, desc, welcome, mid, mname, sysPrompt, netPol, ver, pubScope string
		var starters, channels, accessCfg json.RawMessage
		var skills, conns, kbs, depts []string
		var sbEnabled, enabled bool
		var updated time.Time
		var sessCnt int
		if rows.Scan(&id, &slug, &name, &avatar, &color, &desc, &welcome, &starters, &mid, &mname, &sysPrompt, &skills, &conns, &kbs, &channels, &sbEnabled, &netPol, &ver, &pubScope, &accessCfg, &depts, &enabled, &updated, &sessCnt) == nil {
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "avatar": avatar, "avatar_color": color, "description": desc,
				"welcome_message": welcome, "starter_prompts": starters, "model_provider_id": mid, "model_name": mname,
				"system_prompt": sysPrompt, "skill_ids": skills, "connector_ids": conns, "kb_ids": kbs,
				"channels": channels, "sandbox_enabled": sbEnabled, "network_policy": netPol,
				"version": ver, "publish_scope": pubScope, "access_config": accessCfg,
				"allowed_dept_ids": depts, "enabled": enabled, "updated_at": updated, "session_count": sessCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateAgent(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name            string   `json:"name"`
		Slug            string   `json:"slug"`
		Description     string   `json:"description"`
		WelcomeMessage  string   `json:"welcome_message"`
		StarterPrompts  []string `json:"starter_prompts"`
		ModelProviderID string   `json:"model_provider_id"`
		SystemPrompt    string   `json:"system_prompt"`
		SkillIDs        []string `json:"skill_ids"`
		ConnectorIDs    []string `json:"connector_ids"`
		KBIDs           []string `json:"kb_ids"`
		Channels        []string `json:"channels"`
		SandboxEnabled  bool     `json:"sandbox_enabled"`
		NetworkPolicy   string   `json:"network_policy"`
		AllowedDeptIDs  []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	id := "agent-" + uuid.NewString()[:8]
	if body.Slug == "" {
		body.Slug = id
	}
	if body.NetworkPolicy == "" {
		body.NetworkPolicy = "none"
	}
	if len(body.Channels) == 0 {
		body.Channels = []string{"web", "feishu", "dingtalk", "wecom"}
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	startersJSON, _ := json.Marshal(body.StarterPrompts)
	channelsJSON, _ := json.Marshal(body.Channels)
	var mid *string
	if body.ModelProviderID != "" {
		mid = &body.ModelProviderID
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO agents (id, slug, name, description, welcome_message, starter_prompts, model_provider_id, system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15)
	`, id, body.Slug, body.Name, body.Description, body.WelcomeMessage, string(startersJSON), mid, body.SystemPrompt, body.SkillIDs, body.ConnectorIDs, body.KBIDs, string(channelsJSON), body.SandboxEnabled, body.NetworkPolicy, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_agent", "agent", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdateAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name            string   `json:"name"`
		Description     string   `json:"description"`
		WelcomeMessage  string   `json:"welcome_message"`
		StarterPrompts  []string `json:"starter_prompts"`
		SystemPrompt    string   `json:"system_prompt"`
		ModelProviderID string   `json:"model_provider_id"`
		SandboxEnabled  bool     `json:"sandbox_enabled"`
		NetworkPolicy   string   `json:"network_policy"`
		Enabled         bool     `json:"enabled"`
		SkillIDs        []string `json:"skill_ids"`
		ConnectorIDs    []string `json:"connector_ids"`
		KBIDs           []string `json:"kb_ids"`
		Channels        []string `json:"channels"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var mid *string
	if body.ModelProviderID != "" {
		mid = &body.ModelProviderID
	}
	if body.NetworkPolicy == "" {
		body.NetworkPolicy = "none"
	}
	startersJSON, _ := json.Marshal(body.StarterPrompts)
	if len(body.StarterPrompts) == 0 {
		startersJSON = []byte("[]")
	}
	chJSON, _ := json.Marshal(body.Channels)
	if len(body.Channels) == 0 {
		chJSON = []byte(`["web"]`)
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE agents
		SET name=$2, description=$3, welcome_message=$4, starter_prompts=$5::jsonb, system_prompt=$6,
		    model_provider_id=$7, sandbox_enabled=$8, network_policy=$9, enabled=$10,
		    skill_ids=$11, connector_ids=$12, kb_ids=$13, channels=$14::jsonb, updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.Description, body.WelcomeMessage, string(startersJSON), body.SystemPrompt, mid, body.SandboxEnabled, body.NetworkPolicy, body.Enabled, body.SkillIDs, body.ConnectorIDs, body.KBIDs, string(chJSON))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_agent", "agent", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM agents WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_agent", "agent", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleListRuntimes(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, COALESCE(agent_id,''), session_id, driver, container_id, workspace_path, status, cpu_limit, memory_mb, last_active_at
		FROM runtimes ORDER BY last_active_at DESC LIMIT 50
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, aid, sid, driver, cid, ws, status string
		var cpu float64
		var mem int
		var active time.Time
		if rows.Scan(&id, &aid, &sid, &driver, &cid, &ws, &status, &cpu, &mem, &active) == nil {
			items = append(items, map[string]any{
				"id": id, "agent_id": aid, "session_id": sid, "driver": driver,
				"container_id": cid, "workspace_path": ws, "status": status,
				"cpu_limit": cpu, "memory_mb": mem, "last_active_at": active,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDestroyRuntime(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var cid string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT container_id FROM runtimes WHERE id=$1`, id).Scan(&cid); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "runtime not found"})
		return
	}
	if cid != "" && s.registry.Sandbox != nil {
		_ = s.registry.Sandbox.Destroy(r.Context(), cid)
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE runtimes SET status='destroyed', last_active_at=NOW() WHERE id=$1`, id)
	s.audit(r.Context(), r, "destroy_runtime", "runtime", id, map[string]any{"container_id": cid})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "destroyed"})
}

func (s *Server) handleListSkills(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, slug, name, category, version, description, content_md, policy_mode, allowed_dept_ids, enabled, updated_at
		FROM skills ORDER BY created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, cat, ver, desc, md, pol string
		var depts []string
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &slug, &name, &cat, &ver, &desc, &md, &pol, &depts, &enabled, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "category": cat, "version": ver,
				"description": desc, "content_md": md, "policy_mode": pol,
				"allowed_dept_ids": depts, "enabled": enabled, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateSkill(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name           string   `json:"name"`
		Slug           string   `json:"slug"`
		Category       string   `json:"category"`
		Description    string   `json:"description"`
		ContentMD      string   `json:"content_md"`
		PolicyMode     string   `json:"policy_mode"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	id := "skill-" + uuid.NewString()[:8]
	if body.Slug == "" {
		body.Slug = id
	}
	if body.Category == "" {
		body.Category = "通用办公"
	}
	if body.PolicyMode == "" {
		body.PolicyMode = "default_allow"
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO skills (id, slug, name, category, description, content_md, policy_mode, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
	`, id, body.Slug, body.Name, body.Category, body.Description, body.ContentMD, body.PolicyMode, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_skill", "skill", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleListConnectors(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, slug, name, description, transport, endpoint_url, COALESCE(credential_id,''),
		       tool_allowlist, require_approval_tools, discovered_tools, last_status, last_error, last_synced_at, enabled
		FROM connectors ORDER BY created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, desc, tr, ep, cid, lstat, lerr string
		var allow, hitl, disc json.RawMessage
		var lsync *time.Time
		var enabled bool
		if rows.Scan(&id, &slug, &name, &desc, &tr, &ep, &cid, &allow, &hitl, &disc, &lstat, &lerr, &lsync, &enabled) == nil {
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "description": desc, "transport": tr,
				"endpoint_url": ep, "credential_id": cid, "tool_allowlist": allow,
				"require_approval_tools": hitl, "discovered_tools": disc,
				"last_status": lstat, "last_error": lerr, "last_synced_at": lsync, "enabled": enabled,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateConnector(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name                 string   `json:"name"`
		Slug                 string   `json:"slug"`
		Description          string   `json:"description"`
		Transport            string   `json:"transport"`
		EndpointURL          string   `json:"endpoint_url"`
		CredentialID         string   `json:"credential_id"`
		ToolAllowlist        []string `json:"tool_allowlist"`
		RequireApprovalTools []string `json:"require_approval_tools"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	id := "conn-" + uuid.NewString()[:8]
	if body.Slug == "" {
		body.Slug = "enterprise_" + id
	}
	if body.Transport == "" {
		body.Transport = "streamable_http"
	}
	allowJSON, _ := json.Marshal(body.ToolAllowlist)
	hitlJSON, _ := json.Marshal(body.RequireApprovalTools)
	var cid *string
	if body.CredentialID != "" {
		cid = &body.CredentialID
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO connectors (id, slug, name, description, transport, endpoint_url, credential_id, tool_allowlist, require_approval_tools)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb)
	`, id, body.Slug, body.Name, body.Description, body.Transport, body.EndpointURL, cid, string(allowJSON), string(hitlJSON))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_connector", "connector", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleListCredentials(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, name, cred_type, encrypted_payload, description, allowed_dept_ids, status, rotated_at, created_at
		FROM credentials ORDER BY created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, ctype, enc, desc, status string
		var depts []string
		var rotated, ts time.Time
		if rows.Scan(&id, &name, &ctype, &enc, &desc, &depts, &status, &rotated, &ts) == nil {
			dec, _ := s.vault.Decrypt(enc)
			items = append(items, map[string]any{
				"id": id, "name": name, "cred_type": ctype, "masked_secret": crypto.Mask(dec),
				"description": desc, "allowed_dept_ids": depts, "status": status,
				"rotated_at": rotated, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateCredential(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name           string   `json:"name"`
		CredType       string   `json:"cred_type"`
		SecretValue    string   `json:"secret_value"`
		Description    string   `json:"description"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.SecretValue == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name and secret_value are required"})
		return
	}
	enc, err := s.vault.Encrypt(body.SecretValue)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := "cred-" + uuid.NewString()[:8]
	if body.CredType == "" {
		body.CredType = "api_key"
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO credentials (id, name, cred_type, encrypted_payload, description, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6)
	`, id, body.Name, body.CredType, enc, body.Description, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_credential", "credential", id, map[string]any{"name": body.Name, "type": body.CredType})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name, "masked_secret": crypto.Mask(body.SecretValue)})
}

func (s *Server) handleListKBs(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT kb.id, kb.name, kb.description, COALESCE(kb.kb_type,'document'), kb.allowed_dept_ids,
		       kb.parser_driver, kb.embedding_driver, kb.embedding_model, kb.embedding_dimensions,
		       kb.chunk_size, kb.chunk_overlap, kb.retrieval_mode, kb.vector_weight, kb.keyword_weight,
		       kb.similarity_threshold, kb.rerank_enabled, kb.mmr_enabled, kb.mmr_lambda,
		       kb.faq_score_boost, COALESCE(kb.external_dataset_id,''),
		       (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id) AS doc_count,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id) AS chunk_count,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id AND c.embedding IS NOT NULL) AS vector_count
		FROM knowledge_bases kb ORDER BY kb.created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, desc, kbType, pd, ed, em, rMode, extDS string
		var depts []string
		var dims, cSize, cOver, docCnt, chkCnt, vecCnt int
		var vW, kW, thresh, mmrL, faqB float64
		var rerankOn, mmrOn bool
		if rows.Scan(&id, &name, &desc, &kbType, &depts, &pd, &ed, &em, &dims,
			&cSize, &cOver, &rMode, &vW, &kW, &thresh, &rerankOn, &mmrOn, &mmrL, &faqB, &extDS,
			&docCnt, &chkCnt, &vecCnt) == nil {
			items = append(items, map[string]any{
				"id": id, "name": name, "description": desc, "kb_type": kbType, "allowed_dept_ids": depts,
				"parser_driver": pd, "embedding_driver": ed, "embedding_model": em, "embedding_dimensions": dims,
				"chunk_size": cSize, "chunk_overlap": cOver, "retrieval_mode": rMode,
				"vector_weight": vW, "keyword_weight": kW, "similarity_threshold": thresh,
				"rerank_enabled": rerankOn, "mmr_enabled": mmrOn, "mmr_lambda": mmrL,
				"faq_score_boost": faqB, "external_dataset_id": extDS,
				"doc_count": docCnt, "chunk_count": chkCnt, "vector_count": vecCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateKB(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name            string   `json:"name"`
		Description     string   `json:"description"`
		KBType          string   `json:"kb_type"`
		AllowedDeptIDs  []string `json:"allowed_dept_ids"`
		ParserDriver    string   `json:"parser_driver"`
		EmbeddingDriver string   `json:"embedding_driver"`
		EmbeddingModel  string   `json:"embedding_model"`
		ChunkSize       int      `json:"chunk_size"`
		ChunkOverlap    int      `json:"chunk_overlap"`
		RetrievalMode   string   `json:"retrieval_mode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	id := "kb-" + uuid.NewString()[:8]
	if body.KBType == "" {
		body.KBType = "document"
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	if body.ParserDriver == "" {
		body.ParserDriver = "weknora-docreader"
	}
	if body.EmbeddingDriver == "" {
		body.EmbeddingDriver = "openai-compat"
	}
	if body.EmbeddingModel == "" {
		body.EmbeddingModel = "text-embedding-3-small"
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
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO knowledge_bases (id, name, description, kb_type, allowed_dept_ids, parser_driver, embedding_driver, embedding_model, chunk_size, chunk_overlap, retrieval_mode)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
	`, id, body.Name, body.Description, body.KBType, body.AllowedDeptIDs, body.ParserDriver, body.EmbeddingDriver, body.EmbeddingModel, body.ChunkSize, body.ChunkOverlap, body.RetrievalMode)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_kb", "knowledge_base", id, map[string]any{"name": body.Name, "kb_type": body.KBType, "parser": body.ParserDriver})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUploadKBDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	var body struct {
		Filename string `json:"filename"`
		Content  string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Filename == "" || body.Content == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "filename and content are required"})
		return
	}
	md, err := s.registry.Parser.ParseToMarkdown(r.Context(), body.Filename, strings.NewReader(body.Content))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	docID := "doc-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, status)
		VALUES ($1,$2,$3,$4,$5,'indexing')
	`, docID, kbID, body.Filename, md, s.registry.Parser.Name())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if err := s.registry.Knowledge.IndexMarkdown(r.Context(), kbID, docID, md, nil); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "index_kb_doc", "kb_document", docID, map[string]any{"kb_id": kbID, "filename": body.Filename})
	writeJSON(w, http.StatusCreated, map[string]any{"id": docID, "kb_id": kbID, "filename": body.Filename, "status": "indexed"})
}

func (s *Server) handleSearchKB(w http.ResponseWriter, r *http.Request) {
	var body drivers.AdvancedSearchRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
		resp, err := pgk.AdvancedSearch(r.Context(), body)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, resp)
		return
	}
	hits, err := s.registry.Knowledge.Search(r.Context(), body.Query, body.UserDeptIDs, body.TopK)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": hits})
}
