package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	scope := strings.TrimSpace(r.URL.Query().Get("scope"))
	q := `
		SELECT s.id, COALESCE(s.agent_id,''), COALESCE(a.name,''), COALESCE(s.user_id,''), s.channel, s.title, s.status,
		       COALESCE(s.pinned,FALSE), COALESCE(s.parent_session_id,''), COALESCE(s.permission_mode,'default_safe'),
		       COALESCE(NULLIF(TRIM(s.pinned_instructions), '') IS NOT NULL, FALSE),
		       (SELECT COUNT(*) FROM approval_requests ar WHERE ar.session_id = s.id AND ar.status = 'pending'),
		       s.created_at, s.updated_at
		FROM sessions s
		LEFT JOIN agents a ON a.id = s.agent_id
		WHERE s.channel NOT IN ('eval', 'openai_api')
	`
	var qArgs []any
	if !p.IsSuperAdmin() || scope == "mine" {
		q += ` AND s.user_id = $1`
		qArgs = append(qArgs, p.UserID)
	}
	q += ` ORDER BY COALESCE(s.pinned,FALSE) DESC, s.updated_at DESC LIMIT 80`
	rows, err := s.store.Pool.Query(r.Context(), q, qArgs...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, aid, aname, uid, ch, title, status, parentID, perm string
		var pinned, hasPinnedRules bool
		var pendingApprovals int
		var created, updated time.Time
		if rows.Scan(&id, &aid, &aname, &uid, &ch, &title, &status, &pinned, &parentID, &perm, &hasPinnedRules, &pendingApprovals, &created, &updated) == nil {
			items = append(items, map[string]any{
				"id": id, "agent_id": aid, "agent_name": aname, "user_id": uid,
				"channel": ch, "title": title, "status": status, "pinned": pinned,
				"parent_session_id": parentID, "permission_mode": perm,
				"has_pinned_rules": hasPinnedRules, "pending_approvals": pendingApprovals,
				"created_at": created, "updated_at": updated,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleSessionEvents(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他员工的私密会话记录"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, seq, event_type, content, metadata, created_at
		FROM session_events WHERE session_id=$1 ORDER BY seq ASC
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type apprLive struct {
		status       string
		resultOutput string
		trustSession bool
	}
	apprMap := make(map[string]apprLive)
	if aRows, aErr := s.store.Pool.Query(r.Context(), `
		SELECT id, COALESCE(status,'pending'), COALESCE(tool_output,''), COALESCE(trust_session, FALSE)
		FROM approval_requests WHERE session_id=$1
	`, sid); aErr == nil {
		defer aRows.Close()
		for aRows.Next() {
			var aid, st, out string
			var tr bool
			if aRows.Scan(&aid, &st, &out, &tr) == nil {
				apprMap[aid] = apprLive{status: st, resultOutput: out, trustSession: tr}
			}
		}
	}

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, etype, content string
		var seq int
		var meta json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &seq, &etype, &content, &meta, &ts) == nil {
			var metaVal any = meta
			if etype == "approval_required" && len(apprMap) > 0 {
				var m map[string]any
				if json.Unmarshal(meta, &m) == nil {
					if aid, _ := m["approval_id"].(string); aid != "" {
						if live, ok := apprMap[aid]; ok {
							m["approval_status"] = live.status
							if live.resultOutput != "" {
								m["result_output"] = live.resultOutput
							}
							m["trust_session"] = live.trustSession
							metaVal = m
						}
					}
				}
			}
			items = append(items, map[string]any{
				"id": id, "seq": seq, "type": etype, "content": content, "metadata": metaVal, "timestamp": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": sid, "items": items})
}

func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	q := `
		SELECT a.id, a.slug, a.name, a.avatar, a.avatar_color, a.description, a.welcome_message, a.starter_prompts,
		       COALESCE(a.model_provider_id,''), COALESCE(m.name, m.model_id, '默认模型'), a.system_prompt, a.skill_ids,
		       a.connector_ids, a.kb_ids, a.channels, a.sandbox_enabled, a.network_policy, a.version,
		       a.publish_scope, a.access_config, a.allowed_dept_ids, a.enabled, a.updated_at,
		       (SELECT COUNT(*) FROM sessions s WHERE s.agent_id = a.id) AS session_count,
		       COALESCE(a.enabled_tools, ARRAY[]::TEXT[]), COALESCE(a.max_iterations, 12),
		       COALESCE(a.rag_top_k, 6), COALESCE(a.rerank_mode, 'auto'), COALESCE(a.enable_hyde, FALSE),
		       COALESCE(a.approval_policy, 'auto_safe'), COALESCE(a.require_approval_tools, ARRAY[]::TEXT[]),
		       COALESCE(a.compaction_threshold_pct, 75), COALESCE(a.keep_recent_turns, 4),
		       COALESCE(a.tool_output_max_chars, 6000), COALESCE(a.tool_timeout_sec, 60),
		       COALESCE(a.enable_loop_guard, TRUE),
		       COALESCE(a.temperature, 0.3), COALESCE(a.max_output_tokens, 4096)
		FROM agents a
		LEFT JOIN model_providers m ON m.id = a.model_provider_id
	`
	var qArgs []any
	if !p.IsSuperAdmin() {
		q += ` WHERE a.enabled = TRUE AND (a.publish_scope = 'all' OR a.allowed_dept_ids && $1::text[])`
		qArgs = append(qArgs, p.DeptChain)
	}
	q += ` ORDER BY a.created_at ASC`
	rows, err := s.store.Pool.Query(r.Context(), q, qArgs...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, avatar, color, desc, welcome, mid, mname, sysPrompt, netPol, ver, pubScope, rerankMode, apprPolicy string
		var starters, channels, accessCfg json.RawMessage
		var skills, conns, kbs, depts, enabledTools, reqApprTools []string
		var sbEnabled, enabled, enableHyDE, enableLoopGuard bool
		var updated time.Time
		var sessCnt, maxIter, ragTopK, compactPct, keepTurns, toolMaxChars, toolTimeout, maxOutTokens int
		var temperature float32
		if rows.Scan(&id, &slug, &name, &avatar, &color, &desc, &welcome, &starters, &mid, &mname, &sysPrompt, &skills, &conns, &kbs, &channels, &sbEnabled, &netPol, &ver, &pubScope, &accessCfg, &depts, &enabled, &updated, &sessCnt, &enabledTools, &maxIter, &ragTopK, &rerankMode, &enableHyDE, &apprPolicy, &reqApprTools, &compactPct, &keepTurns, &toolMaxChars, &toolTimeout, &enableLoopGuard, &temperature, &maxOutTokens) == nil {
			if enabledTools == nil {
				enabledTools = []string{}
			}
			if reqApprTools == nil {
				reqApprTools = []string{}
			}
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "avatar": avatar, "avatar_color": color, "description": desc,
				"welcome_message": welcome, "starter_prompts": starters, "model_provider_id": mid, "model_name": mname,
				"system_prompt": sysPrompt, "skill_ids": skills, "connector_ids": conns, "kb_ids": kbs,
				"channels": channels, "sandbox_enabled": sbEnabled, "network_policy": netPol,
				"version": ver, "publish_scope": pubScope, "access_config": accessCfg,
				"allowed_dept_ids": depts, "enabled": enabled, "updated_at": updated, "session_count": sessCnt,
				"enabled_tools": enabledTools, "max_iterations": maxIter, "rag_top_k": ragTopK,
				"rerank_mode": rerankMode, "enable_hyde": enableHyDE,
				"approval_policy": apprPolicy, "require_approval_tools": reqApprTools,
				"compaction_threshold_pct": compactPct, "keep_recent_turns": keepTurns,
				"tool_output_max_chars": toolMaxChars, "tool_timeout_sec": toolTimeout,
				"enable_loop_guard": enableLoopGuard,
				"temperature":       float64(int(float64(temperature)*100+0.5)) / 100,
				"max_output_tokens": maxOutTokens,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleListToolsCatalog(w http.ResponseWriter, r *http.Request) {
	items := drivers.RightPathToolsCatalog()
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "count": len(items)})
}

func (s *Server) canAccessAgent(ctx context.Context, agentID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	var depts []string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(allowed_dept_ids,'{}') FROM agents WHERE id=$1`, agentID).Scan(&depts); err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	return true, canAccessSkillPrincipal(p, depts, nil)
}

func (s *Server) validateAgentBindings(ctx context.Context, kbIDs, skillIDs []string) error {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() {
		return nil
	}
	for _, kbID := range kbIDs {
		kbID = strings.TrimSpace(kbID)
		if kbID != "" && !s.canAccessKB(ctx, kbID) {
			return fmt.Errorf("无权将其他部门专属知识库绑定到智能体: %s", kbID)
		}
	}
	for _, sid := range skillIDs {
		sid = strings.TrimSpace(sid)
		if sid == "" {
			continue
		}
		if exists, ok := s.canAccessSkill(ctx, p, sid); exists && !ok {
			return fmt.Errorf("无权将其他部门专属技能绑定到智能体: %s", sid)
		}
	}
	return nil
}

func (s *Server) handleCreateAgent(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name                   string   `json:"name"`
		Slug                   string   `json:"slug"`
		AvatarColor            string   `json:"avatar_color"`
		Description            string   `json:"description"`
		WelcomeMessage         string   `json:"welcome_message"`
		StarterPrompts         []string `json:"starter_prompts"`
		ModelProviderID        string   `json:"model_provider_id"`
		SystemPrompt           string   `json:"system_prompt"`
		SkillIDs               []string `json:"skill_ids"`
		ConnectorIDs           []string `json:"connector_ids"`
		KBIDs                  []string `json:"kb_ids"`
		Channels               []string `json:"channels"`
		SandboxEnabled         bool     `json:"sandbox_enabled"`
		NetworkPolicy          string   `json:"network_policy"`
		AllowedDeptIDs         []string `json:"allowed_dept_ids"`
		EnabledTools           []string `json:"enabled_tools"`
		AllowedTools           []string `json:"allowed_tools"`
		MaxIterations          int      `json:"max_iterations"`
		RAGTopK                int      `json:"rag_top_k"`
		RerankMode             string   `json:"rerank_mode"`
		EnableHyDE             bool     `json:"enable_hyde"`
		ApprovalPolicy         string   `json:"approval_policy"`
		RequireApprovalTools   []string `json:"require_approval_tools"`
		CompactionThresholdPct int      `json:"compaction_threshold_pct"`
		KeepRecentTurns        int      `json:"keep_recent_turns"`
		ToolOutputMaxChars     int      `json:"tool_output_max_chars"`
		ToolTimeoutSec         int      `json:"tool_timeout_sec"`
		EnableLoopGuard        *bool    `json:"enable_loop_guard"`
		Temperature            *float32 `json:"temperature"`
		MaxOutputTokens        int      `json:"max_output_tokens"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	if err := s.validateAgentBindings(r.Context(), body.KBIDs, body.SkillIDs); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	p := PrincipalFromContext(r.Context())
	scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
	if scopeErr != nil {
		s.audit(r.Context(), r, "rbac_denied", "agent", "create", map[string]any{"requested_depts": body.AllowedDeptIDs})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	id := "agent-" + uuid.NewString()[:8]
	if body.Slug == "" {
		body.Slug = id
	}
	if body.AvatarColor == "" {
		body.AvatarColor = "#0D9468"
	}
	if body.NetworkPolicy == "" {
		body.NetworkPolicy = "none"
	}
	if len(body.Channels) == 0 {
		body.Channels = []string{"web", "feishu", "dingtalk", "wecom"}
	}
	enabledTools := body.EnabledTools
	if len(enabledTools) == 0 && len(body.AllowedTools) > 0 {
		enabledTools = body.AllowedTools
	}
	if body.MaxIterations < 2 || body.MaxIterations > 30 {
		body.MaxIterations = 12
	}
	if body.RAGTopK < 1 || body.RAGTopK > 20 {
		body.RAGTopK = 6
	}
	if body.RerankMode == "" {
		body.RerankMode = "auto"
	}
	if body.ApprovalPolicy != "auto_safe" && body.ApprovalPolicy != "confirm_writes" && body.ApprovalPolicy != "auto_all" {
		body.ApprovalPolicy = "auto_safe"
	}
	if body.CompactionThresholdPct < 50 || body.CompactionThresholdPct > 95 {
		body.CompactionThresholdPct = 75
	}
	if body.KeepRecentTurns < 2 || body.KeepRecentTurns > 12 {
		body.KeepRecentTurns = 4
	}
	if body.ToolOutputMaxChars < 1500 || body.ToolOutputMaxChars > 24000 {
		body.ToolOutputMaxChars = 6000
	}
	if body.ToolTimeoutSec < 10 || body.ToolTimeoutSec > 300 {
		body.ToolTimeoutSec = 60
	}
	enableLoopGuard := true
	if body.EnableLoopGuard != nil {
		enableLoopGuard = *body.EnableLoopGuard
	}
	temperature := float32(0.3)
	if body.Temperature != nil && *body.Temperature >= 0 && *body.Temperature <= 1.5 {
		temperature = *body.Temperature
	}
	maxOutTokens := body.MaxOutputTokens
	if maxOutTokens < 512 || maxOutTokens > 32768 {
		maxOutTokens = 4096
	}
	startersJSON, _ := json.Marshal(nonNilSlice(body.StarterPrompts))
	channelsJSON, _ := json.Marshal(body.Channels)
	var mid *string
	if body.ModelProviderID != "" {
		mid = &body.ModelProviderID
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO agents (
			id, slug, name, avatar_color, description, welcome_message, starter_prompts, model_provider_id, system_prompt,
			skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy, allowed_dept_ids,
			enabled_tools, max_iterations, rag_top_k, rerank_mode, enable_hyde,
			approval_policy, require_approval_tools, compaction_threshold_pct, keep_recent_turns,
			tool_output_max_chars, tool_timeout_sec, enable_loop_guard, temperature, max_output_tokens
		)
		VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)
	`, id, body.Slug, body.Name, body.AvatarColor, body.Description, body.WelcomeMessage, string(startersJSON), mid, body.SystemPrompt,
		nonNilSlice(body.SkillIDs), nonNilSlice(body.ConnectorIDs), nonNilSlice(body.KBIDs), string(channelsJSON), body.SandboxEnabled, body.NetworkPolicy, nonNilSlice(body.AllowedDeptIDs),
		nonNilSlice(enabledTools), body.MaxIterations, body.RAGTopK, body.RerankMode, body.EnableHyDE,
		body.ApprovalPolicy, nonNilSlice(body.RequireApprovalTools), body.CompactionThresholdPct, body.KeepRecentTurns,
		body.ToolOutputMaxChars, body.ToolTimeoutSec, enableLoopGuard, temperature, maxOutTokens)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_agent", "agent", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdateAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属智能体"})
		return
	}
	var body struct {
		Name                   string   `json:"name"`
		Description            string   `json:"description"`
		WelcomeMessage         string   `json:"welcome_message"`
		StarterPrompts         []string `json:"starter_prompts"`
		SystemPrompt           string   `json:"system_prompt"`
		ModelProviderID        string   `json:"model_provider_id"`
		SandboxEnabled         bool     `json:"sandbox_enabled"`
		NetworkPolicy          string   `json:"network_policy"`
		Enabled                bool     `json:"enabled"`
		SkillIDs               []string `json:"skill_ids"`
		ConnectorIDs           []string `json:"connector_ids"`
		KBIDs                  []string `json:"kb_ids"`
		Channels               []string `json:"channels"`
		EnabledTools           []string `json:"enabled_tools"`
		MaxIterations          int      `json:"max_iterations"`
		RAGTopK                int      `json:"rag_top_k"`
		RerankMode             string   `json:"rerank_mode"`
		EnableHyDE             bool     `json:"enable_hyde"`
		ApprovalPolicy         string   `json:"approval_policy"`
		RequireApprovalTools   []string `json:"require_approval_tools"`
		CompactionThresholdPct int      `json:"compaction_threshold_pct"`
		KeepRecentTurns        int      `json:"keep_recent_turns"`
		ToolOutputMaxChars     int      `json:"tool_output_max_chars"`
		ToolTimeoutSec         int      `json:"tool_timeout_sec"`
		EnableLoopGuard        *bool    `json:"enable_loop_guard"`
		Temperature            *float32 `json:"temperature"`
		MaxOutputTokens        int      `json:"max_output_tokens"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := s.validateAgentBindings(r.Context(), body.KBIDs, body.SkillIDs); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	var mid *string
	if body.ModelProviderID != "" {
		mid = &body.ModelProviderID
	}
	if body.NetworkPolicy == "" {
		body.NetworkPolicy = "none"
	}
	if body.MaxIterations < 2 || body.MaxIterations > 30 {
		body.MaxIterations = 12
	}
	if body.RAGTopK < 1 || body.RAGTopK > 20 {
		body.RAGTopK = 6
	}
	if body.RerankMode == "" {
		body.RerankMode = "auto"
	}
	if body.ApprovalPolicy != "auto_safe" && body.ApprovalPolicy != "confirm_writes" && body.ApprovalPolicy != "auto_all" {
		body.ApprovalPolicy = "auto_safe"
	}
	if body.CompactionThresholdPct < 50 || body.CompactionThresholdPct > 95 {
		body.CompactionThresholdPct = 75
	}
	if body.KeepRecentTurns < 2 || body.KeepRecentTurns > 12 {
		body.KeepRecentTurns = 4
	}
	if body.ToolOutputMaxChars < 1500 || body.ToolOutputMaxChars > 24000 {
		body.ToolOutputMaxChars = 6000
	}
	if body.ToolTimeoutSec < 10 || body.ToolTimeoutSec > 300 {
		body.ToolTimeoutSec = 60
	}
	enableLoopGuard := true
	if body.EnableLoopGuard != nil {
		enableLoopGuard = *body.EnableLoopGuard
	}
	temperature := float32(0.3)
	if body.Temperature != nil && *body.Temperature >= 0 && *body.Temperature <= 1.5 {
		temperature = *body.Temperature
	}
	maxOutTokens := body.MaxOutputTokens
	if maxOutTokens < 512 || maxOutTokens > 32768 {
		maxOutTokens = 4096
	}
	if body.EnabledTools == nil {
		body.EnabledTools = []string{}
	}
	if body.RequireApprovalTools == nil {
		body.RequireApprovalTools = []string{}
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
		    skill_ids=$11, connector_ids=$12, kb_ids=$13, channels=$14::jsonb,
		    enabled_tools=$15, max_iterations=$16, rag_top_k=$17, rerank_mode=$18, enable_hyde=$19,
		    approval_policy=$20, require_approval_tools=$21, compaction_threshold_pct=$22,
		    keep_recent_turns=$23, tool_output_max_chars=$24, tool_timeout_sec=$25, enable_loop_guard=$26,
		    temperature=$27, max_output_tokens=$28,
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.Description, body.WelcomeMessage, string(startersJSON), body.SystemPrompt, mid, body.SandboxEnabled, body.NetworkPolicy, body.Enabled, nonNilSlice(body.SkillIDs), nonNilSlice(body.ConnectorIDs), nonNilSlice(body.KBIDs), string(chJSON), nonNilSlice(body.EnabledTools), body.MaxIterations, body.RAGTopK, body.RerankMode, body.EnableHyDE, body.ApprovalPolicy, nonNilSlice(body.RequireApprovalTools), body.CompactionThresholdPct, body.KeepRecentTurns, body.ToolOutputMaxChars, body.ToolTimeoutSec, enableLoopGuard, temperature, maxOutTokens)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_agent", "agent", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属智能体"})
		return
	}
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
	now := time.Now()
	staleCount := 0
	for rows.Next() {
		var id, name, ctype, enc, desc, status string
		var depts []string
		var rotated, ts time.Time
		if rows.Scan(&id, &name, &ctype, &enc, &desc, &depts, &status, &rotated, &ts) == nil {
			dec, _ := s.vault.Decrypt(enc)
			refTime := rotated
			if refTime.IsZero() {
				refTime = ts
			}
			ageDays := int(now.Sub(refTime).Hours() / 24)
			if ageDays < 0 {
				ageDays = 0
			}
			needsRotation := ageDays >= 90
			if needsRotation {
				staleCount++
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "cred_type": ctype, "masked_secret": crypto.Mask(dec),
				"description": desc, "allowed_dept_ids": depts, "status": status,
				"rotated_at": rotated, "created_at": ts,
				"age_days": ageDays, "needs_rotation": needsRotation,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "stale_count": staleCount})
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
	p := PrincipalFromContext(r.Context())
	q := `
		SELECT kb.id, kb.name, kb.description, COALESCE(kb.kb_type,'document'), kb.allowed_dept_ids,
		       kb.parser_driver, kb.embedding_driver, kb.embedding_model, kb.embedding_dimensions,
		       kb.chunk_size, kb.chunk_overlap, kb.retrieval_mode, kb.vector_weight, kb.keyword_weight,
		       kb.similarity_threshold, kb.rerank_enabled, kb.mmr_enabled, kb.mmr_lambda,
		       kb.faq_score_boost, COALESCE(kb.external_dataset_id,''),
		       COALESCE(kb.index_rag,TRUE), COALESCE(kb.index_wiki,FALSE),
		       COALESCE(kb.embedding_model_id,''), COALESCE(kb.llm_model_id,''), COALESCE(kb.rerank_model_id,''),
		       COALESCE(kb.vlm_model_id,''), COALESCE(kb.asr_model_id,''),
		       COALESCE(kb.parser_engine_rules,'[]'::jsonb), COALESCE(kb.chunking_config,'{}'::jsonb),
		       COALESCE(kb.image_processing_config,'{}'::jsonb), COALESCE(kb.audio_processing_config,'{}'::jsonb),
		       COALESCE(kb.graph_config,'{}'::jsonb), COALESCE(kb.advanced_config,'{}'::jsonb),
		       (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id) AS doc_count,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id) AS chunk_count,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id AND c.embedding IS NOT NULL) AS vector_count,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id AND COALESCE(c.chunk_type,'text') = 'parent') AS parent_chunk_count,
		       (SELECT COUNT(*) FROM kb_entities e WHERE e.kb_id = kb.id) AS entity_count
		FROM knowledge_bases kb
	`
	var qArgs []any
	if !p.IsSuperAdmin() {
		q += ` WHERE kb.allowed_dept_ids && $1::text[]`
		qArgs = append(qArgs, p.DeptChain)
	}
	q += ` ORDER BY kb.created_at ASC`
	rows, err := s.store.Pool.Query(r.Context(), q, qArgs...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, desc, kbType, pd, ed, em, rMode, extDS string
		var embMID, llmMID, rrMID, vlmMID, asrMID string
		var rulesRaw, chkRaw, imgRaw, audRaw, grpRaw, advRaw json.RawMessage
		var depts []string
		var dims, cSize, cOver, docCnt, chkCnt, vecCnt, parentCnt, entCnt int
		var vW, kW, thresh, mmrL, faqB float64
		var rerankOn, mmrOn, idxRAG, idxWiki bool
		if rows.Scan(&id, &name, &desc, &kbType, &depts, &pd, &ed, &em, &dims,
			&cSize, &cOver, &rMode, &vW, &kW, &thresh, &rerankOn, &mmrOn, &mmrL, &faqB, &extDS,
			&idxRAG, &idxWiki, &embMID, &llmMID, &rrMID, &vlmMID, &asrMID,
			&rulesRaw, &chkRaw, &imgRaw, &audRaw, &grpRaw, &advRaw,
			&docCnt, &chkCnt, &vecCnt, &parentCnt, &entCnt) == nil {
			items = append(items, map[string]any{
				"id": id, "name": name, "description": desc, "kb_type": kbType, "allowed_dept_ids": depts,
				"parser_driver": pd, "embedding_driver": ed, "embedding_model": em, "embedding_dimensions": dims,
				"chunk_size": cSize, "chunk_overlap": cOver, "retrieval_mode": rMode,
				"vector_weight": vW, "keyword_weight": kW, "similarity_threshold": thresh,
				"rerank_enabled": rerankOn, "mmr_enabled": mmrOn, "mmr_lambda": mmrL,
				"faq_score_boost": faqB, "external_dataset_id": extDS,
				"index_rag": idxRAG, "index_wiki": idxWiki,
				"embedding_model_id": embMID, "llm_model_id": llmMID, "rerank_model_id": rrMID,
				"vlm_model_id": vlmMID, "asr_model_id": asrMID,
				"parser_engine_rules": rulesRaw, "chunking_config": chkRaw,
				"image_processing_config": imgRaw, "audio_processing_config": audRaw,
				"graph_config": grpRaw, "advanced_config": advRaw,
				"doc_count": docCnt, "chunk_count": chkCnt, "vector_count": vecCnt, "parent_chunk_count": parentCnt, "entity_count": entCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateKB(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name                  string          `json:"name"`
		Description           string          `json:"description"`
		KBType                string          `json:"kb_type"`
		AllowedDeptIDs        []string        `json:"allowed_dept_ids"`
		ParserDriver          string          `json:"parser_driver"`
		EmbeddingDriver       string          `json:"embedding_driver"`
		EmbeddingModel        string          `json:"embedding_model"`
		ChunkSize             int             `json:"chunk_size"`
		ChunkOverlap          int             `json:"chunk_overlap"`
		RetrievalMode         string          `json:"retrieval_mode"`
		IndexRAG              *bool           `json:"index_rag"`
		IndexWiki             *bool           `json:"index_wiki"`
		EmbeddingModelID      string          `json:"embedding_model_id"`
		LLMModelID            string          `json:"llm_model_id"`
		RerankModelID         string          `json:"rerank_model_id"`
		VLMModelID            string          `json:"vlm_model_id"`
		ASRModelID            string          `json:"asr_model_id"`
		ParserEngineRules     json.RawMessage `json:"parser_engine_rules"`
		ChunkingConfig        json.RawMessage `json:"chunking_config"`
		ImageProcessingConfig json.RawMessage `json:"image_processing_config"`
		AudioProcessingConfig json.RawMessage `json:"audio_processing_config"`
		GraphConfig           json.RawMessage `json:"graph_config"`
		AdvancedConfig        json.RawMessage `json:"advanced_config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	p := PrincipalFromContext(r.Context())
	scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
	if scopeErr != nil {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_base", "create", map[string]any{"requested_depts": body.AllowedDeptIDs})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	id := "kb-" + uuid.NewString()[:8]
	if body.KBType == "" {
		body.KBType = "document"
	}
	if body.ParserDriver == "" {
		body.ParserDriver = "weknora-docreader"
	}
	if body.EmbeddingDriver == "" {
		body.EmbeddingDriver = "openai-compat"
	}
	if body.EmbeddingModel == "" {
		if strings.TrimSpace(body.EmbeddingModelID) != "" {
			_ = s.store.Pool.QueryRow(r.Context(), `SELECT model_id FROM model_providers WHERE id=$1 AND enabled=TRUE`, strings.TrimSpace(body.EmbeddingModelID)).Scan(&body.EmbeddingModel)
		}
		if body.EmbeddingModel == "" {
			_ = s.store.Pool.QueryRow(r.Context(), `SELECT model_id FROM model_providers WHERE enabled=TRUE AND model_type='embedding' AND api_key_encrypted <> '' ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1`).Scan(&body.EmbeddingModel)
		}
		if body.EmbeddingModel == "" {
			body.EmbeddingModel = "text-embedding-3-small"
		}
	}
	if body.ChunkSize < 100 {
		body.ChunkSize = 600
	}
	if body.ChunkOverlap <= 0 {
		body.ChunkOverlap = 100
	}
	if body.RetrievalMode == "" {
		body.RetrievalMode = "hybrid"
	}
	indexRAG := true
	if body.IndexRAG != nil {
		indexRAG = *body.IndexRAG
	}
	indexWiki := false
	if body.IndexWiki != nil {
		indexWiki = *body.IndexWiki
	}
	jsonOr := func(raw json.RawMessage, fallback string) string {
		if len(strings.TrimSpace(string(raw))) > 1 {
			return string(raw)
		}
		return fallback
	}
	rulesJSON := jsonOr(body.ParserEngineRules, `[{"group":"pdf","extensions":["pdf"],"engine":"builtin"},{"group":"office","extensions":["doc","docx","xls","xlsx","ppt","pptx"],"engine":"builtin"},{"group":"text","extensions":["md","markdown","txt","csv","tsv","html","htm","mhtml","mht","eml","epub","xmind"],"engine":"simple"},{"group":"image","extensions":["png","jpg","jpeg","webp","bmp","gif","tiff"],"engine":"builtin"}]`)
	chkJSON := jsonOr(body.ChunkingConfig, fmt.Sprintf(`{"strategy":"auto","chunk_size":%d,"chunk_overlap":%d,"separators":["\n\n","\n","。","！","？",". ","! ","? ","；","; "],"enable_parent_child":false,"parent_chunk_size":2400,"child_chunk_size":400,"preserve_tables":true,"enable_context_prefix":true}`, body.ChunkSize, body.ChunkOverlap))
	imgJSON := jsonOr(body.ImageProcessingConfig, `{"enabled":true,"pipeline":"smart_vlm_ocr","vlm_model_id":"","custom_prompt":"","max_images_per_doc":18}`)
	audJSON := jsonOr(body.AudioProcessingConfig, `{"enabled":false,"asr_model_id":"","language":"zh","prompt":""}`)
	grpJSON := jsonOr(body.GraphConfig, `{"enabled":true,"auto_extract_on_upload":false,"mode":"llm","entity_types":["组织/部门","人物/角色","制度/规范","流程/审批","金额/标准","系统/工具","风险条款","文档"],"relation_types":["属于","负责","审批","适用于","限制","触发","包含","关联"],"custom_instructions":"","max_hops":2,"auto_fuse":true}`)
	advJSON := jsonOr(body.AdvancedConfig, `{"enable_question_gen":false,"question_count":3,"question_instructions":"","enable_hyde":false,"enable_query_expansion":true,"enable_parent_resolve":true,"enable_neighbor_expand":true,"rerank_mode":"auto","rerank_threshold":0.2,"wiki_boost_factor":1.3}`)

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO knowledge_bases (
			id, name, description, kb_type, allowed_dept_ids, parser_driver, embedding_driver, embedding_model,
			chunk_size, chunk_overlap, retrieval_mode, index_rag, index_wiki,
			embedding_model_id, llm_model_id, rerank_model_id, vlm_model_id, asr_model_id,
			parser_engine_rules, chunking_config, image_processing_config, audio_processing_config, graph_config, advanced_config
		)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,$21::jsonb,$22::jsonb,$23::jsonb,$24::jsonb)
	`, id, body.Name, body.Description, body.KBType, body.AllowedDeptIDs, body.ParserDriver, body.EmbeddingDriver, body.EmbeddingModel,
		body.ChunkSize, body.ChunkOverlap, body.RetrievalMode, indexRAG, indexWiki,
		body.EmbeddingModelID, body.LLMModelID, body.RerankModelID, body.VLMModelID, body.ASRModelID,
		rulesJSON, chkJSON, imgJSON, audJSON, grpJSON, advJSON)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// If Wiki Knowledge Base indexing strategy is enabled, automatically provision a linked Living Wiki space!
	wikiSpaceID := ""
	if indexWiki {
		wikiSpaceID = "wiki-" + uuid.NewString()[:8]
		_, _ = s.store.Pool.Exec(r.Context(), `
			INSERT INTO wiki_spaces (id, name, slug, description, source_type, kb_id, granularity, status, progress_note, allowed_dept_ids)
			VALUES ($1,$2,$3,$4,'kb',$5,'standard','idle','已随知识库自动创建，上传文档后可一键合成互链 Wiki 页面',$6)
		`, wikiSpaceID, body.Name+" · Living Wiki", wikiSpaceID, body.Description, id, body.AllowedDeptIDs)
	}
	s.audit(r.Context(), r, "create_kb", "knowledge_base", id, map[string]any{"name": body.Name, "kb_type": body.KBType, "index_rag": indexRAG, "index_wiki": indexWiki})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name, "wiki_space_id": wikiSpaceID})
}

func (s *Server) handleUploadKBDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库上传文档"})
		return
	}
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
		s.cleanupFailedKBDoc(r.Context(), docID, "")
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "index_kb_doc", "kb_document", docID, map[string]any{"kb_id": kbID, "filename": body.Filename})
	writeJSON(w, http.StatusCreated, map[string]any{"id": docID, "kb_id": kbID, "filename": body.Filename, "status": "indexed"})
}

// enforceSearchRBAC prevents non-super_admin users from spoofing arbitrary user_dept_ids
// in /api/v1/knowledge-bases/search while allowing super_admin to simulate any department in the RBAC debugger.
func enforceSearchRBAC(p RequestPrincipal, body drivers.AdvancedSearchRequest) (drivers.AdvancedSearchRequest, bool) {
	if p.IsSuperAdmin() {
		return body, false
	}
	allowedSet := make(map[string]bool, len(p.DeptChain))
	for _, d := range p.DeptChain {
		allowedSet[d] = true
	}
	spoofed := false
	if len(body.UserDeptIDs) == 0 {
		spoofed = true
	} else {
		for _, reqDept := range body.UserDeptIDs {
			if !allowedSet[reqDept] {
				spoofed = true
				break
			}
		}
	}
	deptCopy := make([]string, len(p.DeptChain))
	copy(deptCopy, p.DeptChain)
	if len(deptCopy) == 0 {
		deptCopy = []string{"dept-root"}
	}
	body.UserDeptIDs = deptCopy
	return body, spoofed
}

func (s *Server) handleSearchKB(w http.ResponseWriter, r *http.Request) {
	var body drivers.AdvancedSearchRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	p := PrincipalFromContext(r.Context())
	var spoofed bool
	body, spoofed = enforceSearchRBAC(p, body)
	if spoofed {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_base", "search", map[string]any{
			"reason":   "clamped_spoofed_user_dept_ids",
			"enforced": body.UserDeptIDs,
		})
	}
	if p.IsSuperAdmin() && len(body.UserDeptIDs) == 0 && strings.TrimSpace(body.DeptID) == "" {
		body.UserDeptIDs = s.loadAllDepartmentIDs(r.Context())
	}
	if !p.IsSuperAdmin() && len(body.KBIDs) > 0 {
		safeKBs := make([]string, 0, len(body.KBIDs))
		for _, kid := range body.KBIDs {
			if s.canAccessKB(r.Context(), kid) {
				safeKBs = append(safeKBs, kid)
			}
		}
		if len(safeKBs) == 0 {
			writeJSON(w, http.StatusOK, map[string]any{"items": []any{}, "engine_used": "rbac_blocked", "latency_ms": 0})
			return
		}
		body.KBIDs = safeKBs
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
