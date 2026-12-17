package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/google/uuid"
)

func validateTrafficWeights(weights map[string]int) error {
	if len(weights) == 0 {
		return fmt.Errorf("流量权重配置不能为空")
	}
	total := 0
	for vid, wv := range weights {
		if wv < 0 || wv > 100 {
			return fmt.Errorf("版本 %s 的流量权重 %d 必须在 0~100 之间", vid, wv)
		}
		total += wv
	}
	if total != 100 {
		return fmt.Errorf("所有版本流量比例之和必须等于 100%%（当前为 %d%%）", total)
	}
	return nil
}

func (s *Server) handleCloneAgent(w http.ResponseWriter, r *http.Request) {
	srcID := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), srcID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权克隆其他部门专属智能体"})
		return
	}
	newID := "agent-" + uuid.NewString()[:8]
	newSlug := newID
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO agents (id, slug, name, avatar, avatar_color, description, welcome_message, starter_prompts, model_provider_id,
		                    system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy,
		                    enabled_tools, max_iterations, rag_top_k, rerank_mode, enable_hyde,
		                    approval_policy, require_approval_tools, compaction_threshold_pct, keep_recent_turns,
		                    tool_output_max_chars, tool_timeout_sec, enable_loop_guard, temperature, max_output_tokens,
		                    version, publish_scope, access_config, allowed_dept_ids, enabled)
		SELECT $2, $3, name || ' (副本)', avatar, avatar_color, description, welcome_message, starter_prompts, model_provider_id,
		       system_prompt, skill_ids, connector_ids, kb_ids, channels, sandbox_enabled, network_policy,
		       enabled_tools, max_iterations, rag_top_k, rerank_mode, enable_hyde,
		       approval_policy, require_approval_tools, compaction_threshold_pct, keep_recent_turns,
		       tool_output_max_chars, tool_timeout_sec, enable_loop_guard, temperature, max_output_tokens,
		       'V1.0', publish_scope, access_config, allowed_dept_ids, enabled
		FROM agents WHERE id=$1
	`, srcID, newID, newSlug)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "clone_agent", "agent", newID, map[string]any{"source_id": srcID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": newID})
}

func (s *Server) handleUpdateAgentAccess(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属智能体接入配置"})
		return
	}
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	b, _ := json.Marshal(body)
	_, err := s.store.Pool.Exec(r.Context(), `UPDATE agents SET access_config=$2::jsonb, updated_at=NOW() WHERE id=$1`, id, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_agent_access", "agent", id, body)
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "access_config": body})
}

func (s *Server) handleUpdateAgentPublishScope(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属智能体发布范围"})
		return
	}
	var body struct {
		PublishScope   string   `json:"publish_scope"` // none | all | specific_depts
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	p := PrincipalFromContext(r.Context())
	if body.PublishScope == "" {
		if p.IsSuperAdmin() {
			body.PublishScope = "all"
		} else {
			body.PublishScope = "specific_depts"
		}
	}
	if body.PublishScope == "all" && !p.IsSuperAdmin() {
		s.audit(r.Context(), r, "rbac_denied", "agent", id, map[string]any{"action": "publish_all"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "将智能体发布到全公司范围仅限企业超级管理员执行"})
		return
	}
	scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
	if scopeErr != nil {
		s.audit(r.Context(), r, "rbac_denied", "agent", id, map[string]any{"requested_depts": body.AllowedDeptIDs})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	_, err := s.store.Pool.Exec(r.Context(),
		`UPDATE agents SET publish_scope=$2, allowed_dept_ids=$3, updated_at=NOW() WHERE id=$1`,
		id, body.PublishScope, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "publish_agent_scope", "agent", id, map[string]any{"scope": body.PublishScope, "depts": body.AllowedDeptIDs})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "publish_scope": body.PublishScope})
}

func (s *Server) handleAgentCard(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权发现其他部门专属智能体 A2A 卡片"})
		return
	}
	var name, desc, ver string
	var accessRaw json.RawMessage
	if err := s.store.Pool.QueryRow(r.Context(),
		`SELECT name, description, version, access_config FROM agents WHERE id=$1`, id).
		Scan(&name, &desc, &ver, &accessRaw); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	var access map[string]any
	_ = json.Unmarshal(accessRaw, &access)
	if enabled, ok := access["a2a_enabled"].(bool); ok && !enabled {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "A2A discovery is disabled for this agent"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"protocol":    "a2a/1.0",
		"agent_id":    id,
		"name":        name,
		"description": desc,
		"version":     ver,
		"endpoint":    fmt.Sprintf("/api/v1/chat/stream?agent_id=%s", id),
		"capabilities": map[string]bool{
			"streaming":      true,
			"sandbox_tools":  true,
			"enterprise_rag": true,
		},
	})
}

func (s *Server) handleListAgentVersions(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他部门专属智能体版本记录"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT v.id, v.version_tag, v.traffic_weight, v.description, COALESCE(v.model_provider_id,''),
		       COALESCE(m.name, m.model_id, '默认模型'), v.system_prompt, v.welcome_message, v.starter_prompts,
		       v.skill_ids, v.connector_ids, v.kb_ids, v.manifest, v.published_by, v.created_at
		FROM agent_versions v
		LEFT JOIN model_providers m ON m.id = v.model_provider_id
		WHERE v.agent_id=$1
		ORDER BY v.created_at DESC
	`, aid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, tag, desc, mid, mname, sys, wel, pub string
		var weight int
		var starters, manifest json.RawMessage
		var skills, conns, kbs []string
		var ts time.Time
		if rows.Scan(&id, &tag, &weight, &desc, &mid, &mname, &sys, &wel, &starters, &skills, &conns, &kbs, &manifest, &pub, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "version_tag": tag, "traffic_weight": weight, "description": desc,
				"model_provider_id": mid, "model_name": mname, "system_prompt": sys,
				"welcome_message": wel, "starter_prompts": starters, "skill_ids": skills,
				"connector_ids": conns, "kb_ids": kbs, "manifest": manifest,
				"published_by": pub, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateAgentVersion(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权为其他部门专属智能体发布版本"})
		return
	}
	var body struct {
		VersionTag    string `json:"version_tag"`
		Description   string `json:"description"`
		SetActiveMain bool   `json:"set_active_main"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var count int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM agent_versions WHERE agent_id=$1`, aid).Scan(&count)
	if body.VersionTag == "" {
		body.VersionTag = fmt.Sprintf("V%d.0", count+1)
	}
	vid := "ver-" + uuid.NewString()[:8]

	// Snapshot current agent state (including runtime/HITL/context guardrails) into immutable Manifest v2.0 version record
	var mid *string
	var sys, wel, apprPolicy string
	var starters json.RawMessage
	var skills, conns, kbs, reqApprTools []string
	var maxIter, compactPct, keepTurns, toolMaxChars, toolTimeout, maxOutTokens int
	var enableLoopGuard bool
	var temperature float32
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT model_provider_id, system_prompt, welcome_message, starter_prompts, skill_ids, connector_ids, kb_ids,
		       COALESCE(max_iterations, 12), COALESCE(approval_policy, 'auto_safe'), COALESCE(require_approval_tools, ARRAY[]::TEXT[]),
		       COALESCE(compaction_threshold_pct, 75), COALESCE(keep_recent_turns, 4), COALESCE(tool_output_max_chars, 6000),
		       COALESCE(tool_timeout_sec, 60), COALESCE(enable_loop_guard, TRUE), COALESCE(temperature, 0.3), COALESCE(max_output_tokens, 4096)
		FROM agents WHERE id=$1
	`, aid).Scan(&mid, &sys, &wel, &starters, &skills, &conns, &kbs,
		&maxIter, &apprPolicy, &reqApprTools, &compactPct, &keepTurns, &toolMaxChars, &toolTimeout, &enableLoopGuard, &temperature, &maxOutTokens); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}

	skillRefs := make([]map[string]string, 0, len(skills))
	for _, sk := range skills {
		skillRefs = append(skillRefs, map[string]string{"type": "skill", "id": sk, "version": "latest"})
	}
	mcpRefs := make([]map[string]string, 0, len(conns))
	for _, cn := range conns {
		mcpRefs = append(mcpRefs, map[string]string{"id": cn})
	}
	manifestObj := map[string]any{
		"version":       "2.0",
		"system_prompt": sys,
		"skills":        skillRefs,
		"mcp_servers":   mcpRefs,
		"metadata":      map[string]any{"welcome_message": wel},
		"runtime_config": versionRuntimeConfig{
			MaxIterations:          maxIter,
			ApprovalPolicy:         apprPolicy,
			RequireApprovalTools:   nonNilSlice(reqApprTools),
			CompactionThresholdPct: compactPct,
			KeepRecentTurns:        keepTurns,
			ToolOutputMaxChars:     toolMaxChars,
			ToolTimeoutSec:         toolTimeout,
			EnableLoopGuard:        enableLoopGuard,
			Temperature:            float64(int(float64(temperature)*100+0.5)) / 100,
			MaxOutputTokens:        maxOutTokens,
		},
	}
	manifestJSON, _ := json.Marshal(manifestObj)

	weight := 0
	if body.SetActiveMain || count == 0 {
		weight = 100
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE agent_versions SET traffic_weight=0 WHERE agent_id=$1`, aid)
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE agents SET version=$2, updated_at=NOW() WHERE id=$1`, aid, body.VersionTag)
	}

	p := PrincipalFromContext(r.Context())
	pubBy := p.DisplayName
	if pubBy == "" {
		pubBy = p.UserID
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO agent_versions (id, agent_id, version_tag, traffic_weight, description, model_provider_id, system_prompt, welcome_message, starter_prompts, skill_ids, connector_ids, kb_ids, manifest, published_by)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13::jsonb,$14)
	`, vid, aid, body.VersionTag, weight, body.Description, mid, sys, wel, string(starters), skills, conns, kbs, string(manifestJSON), pubBy)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "publish_version", "agent_version", vid, map[string]any{"agent_id": aid, "version": body.VersionTag})
	writeJSON(w, http.StatusCreated, map[string]any{"id": vid, "version_tag": body.VersionTag, "traffic_weight": weight})
}

func (s *Server) handleUpdateAgentTraffic(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权调整其他部门专属智能体灰度流量"})
		return
	}
	var body struct {
		Weights map[string]int `json:"weights"` // version_id -> percentage (0..100)
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := validateTrafficWeights(body.Weights); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	for vid, wv := range body.Weights {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE agent_versions SET traffic_weight=$3 WHERE id=$1 AND agent_id=$2`, vid, aid, wv)
	}
	s.audit(r.Context(), r, "update_traffic_routing", "agent", aid, map[string]any{"weights": body.Weights})
	writeJSON(w, http.StatusOK, map[string]any{"status": "updated", "weights": body.Weights})
}

func (s *Server) handleDeleteAgentVersion(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	vid := r.PathValue("vid")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属智能体版本"})
		return
	}
	tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM agent_versions WHERE id=$1 AND agent_id=$2`, vid, aid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "目标版本不属于该智能体或不存在"})
		return
	}
	s.audit(r.Context(), r, "delete_agent_version", "agent_version", vid, map[string]any{"agent_id": aid})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": vid})
}

// handleRollbackAgentVersion restores an immutable agent_versions snapshot back onto the live Agent
// and switches 100% traffic routing cleanly to the restored version.
func (s *Server) handleRollbackAgentVersion(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	vid := r.PathValue("vid")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权回滚其他部门专属智能体版本"})
		return
	}
	var vTag, sys, wel string
	var mid *string
	var starters, manifestRaw json.RawMessage
	var skills, conns, kbs []string
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT version_tag, model_provider_id, system_prompt, welcome_message, COALESCE(starter_prompts,'[]'::jsonb),
		       COALESCE(skill_ids,'{}'), COALESCE(connector_ids,'{}'), COALESCE(kb_ids,'{}'), COALESCE(manifest,'{}'::jsonb)
		FROM agent_versions
		WHERE id=$1 AND agent_id=$2
	`, vid, aid).Scan(&vTag, &mid, &sys, &wel, &starters, &skills, &conns, &kbs, &manifestRaw)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "目标版本快照不存在"})
		return
	}
	if rt := extractVersionRuntimeConfig(manifestRaw); rt != nil {
		_, err = s.store.Pool.Exec(r.Context(), `
			UPDATE agents
			SET model_provider_id=$2, system_prompt=$3, welcome_message=$4, starter_prompts=$5::jsonb,
			    skill_ids=$6, connector_ids=$7, kb_ids=$8, version=$9,
			    max_iterations=$10, approval_policy=$11, require_approval_tools=$12,
			    compaction_threshold_pct=$13, keep_recent_turns=$14, tool_output_max_chars=$15,
			    tool_timeout_sec=$16, enable_loop_guard=$17, temperature=$18, max_output_tokens=$19,
			    updated_at=NOW()
			WHERE id=$1
		`, aid, mid, sys, wel, string(starters), nonNilSlice(skills), nonNilSlice(conns), nonNilSlice(kbs), vTag,
			rt.MaxIterations, rt.ApprovalPolicy, nonNilSlice(rt.RequireApprovalTools),
			rt.CompactionThresholdPct, rt.KeepRecentTurns, rt.ToolOutputMaxChars,
			rt.ToolTimeoutSec, rt.EnableLoopGuard, float32(rt.Temperature), rt.MaxOutputTokens)
	} else {
		_, err = s.store.Pool.Exec(r.Context(), `
			UPDATE agents
			SET model_provider_id=$2, system_prompt=$3, welcome_message=$4, starter_prompts=$5::jsonb,
			    skill_ids=$6, connector_ids=$7, kb_ids=$8, version=$9, updated_at=NOW()
			WHERE id=$1
		`, aid, mid, sys, wel, string(starters), nonNilSlice(skills), nonNilSlice(conns), nonNilSlice(kbs), vTag)
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE agent_versions SET traffic_weight=0 WHERE agent_id=$1`, aid)
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE agent_versions SET traffic_weight=100 WHERE id=$1 AND agent_id=$2`, vid, aid)
	s.audit(r.Context(), r, "rollback_agent_version", "agent_version", vid, map[string]any{
		"agent_id": aid, "version_tag": vTag,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "agent_id": aid, "version_id": vid, "version_tag": vTag, "traffic_weight": 100,
	})
}

type versionRuntimeConfig struct {
	MaxIterations          int      `json:"max_iterations"`
	ApprovalPolicy         string   `json:"approval_policy"`
	RequireApprovalTools   []string `json:"require_approval_tools"`
	CompactionThresholdPct int      `json:"compaction_threshold_pct"`
	KeepRecentTurns        int      `json:"keep_recent_turns"`
	ToolOutputMaxChars     int      `json:"tool_output_max_chars"`
	ToolTimeoutSec         int      `json:"tool_timeout_sec"`
	EnableLoopGuard        bool     `json:"enable_loop_guard"`
	Temperature            float64  `json:"temperature"`
	MaxOutputTokens        int      `json:"max_output_tokens"`
}

func extractVersionRuntimeConfig(manifestRaw json.RawMessage) *versionRuntimeConfig {
	if len(manifestRaw) == 0 {
		return nil
	}
	var env struct {
		RuntimeConfig *versionRuntimeConfig `json:"runtime_config"`
	}
	if err := json.Unmarshal(manifestRaw, &env); err != nil || env.RuntimeConfig == nil {
		return nil
	}
	rt := *env.RuntimeConfig
	if rt.MaxIterations < 2 || rt.MaxIterations > 30 {
		rt.MaxIterations = 12
	}
	if rt.ApprovalPolicy != "auto_safe" && rt.ApprovalPolicy != "confirm_writes" && rt.ApprovalPolicy != "auto_all" {
		rt.ApprovalPolicy = "auto_safe"
	}
	if rt.CompactionThresholdPct < 50 || rt.CompactionThresholdPct > 95 {
		rt.CompactionThresholdPct = 75
	}
	if rt.KeepRecentTurns < 2 || rt.KeepRecentTurns > 12 {
		rt.KeepRecentTurns = 4
	}
	if rt.ToolOutputMaxChars < 1500 || rt.ToolOutputMaxChars > 24000 {
		rt.ToolOutputMaxChars = 6000
	}
	if rt.ToolTimeoutSec < 10 || rt.ToolTimeoutSec > 300 {
		rt.ToolTimeoutSec = 60
	}
	if rt.Temperature < 0 || rt.Temperature > 1.5 {
		rt.Temperature = 0.3
	}
	if rt.MaxOutputTokens < 512 || rt.MaxOutputTokens > 32768 {
		rt.MaxOutputTokens = 4096
	}
	if rt.RequireApprovalTools == nil {
		rt.RequireApprovalTools = []string{}
	}
	return &rt
}

type metricsWindowSpec struct {
	Key        string
	Lookback   time.Duration
	Slots      int
	SlotStep   time.Duration
	TimeFormat string
}

func resolveMetricsRange(raw string) metricsWindowSpec {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "7d":
		return metricsWindowSpec{
			Key:        "7d",
			Lookback:   7 * 24 * time.Hour,
			Slots:      7,
			SlotStep:   24 * time.Hour,
			TimeFormat: "01-02",
		}
	case "30d":
		return metricsWindowSpec{
			Key:        "30d",
			Lookback:   30 * 24 * time.Hour,
			Slots:      10,
			SlotStep:   72 * time.Hour,
			TimeFormat: "01-02",
		}
	default:
		return metricsWindowSpec{
			Key:        "24h",
			Lookback:   24 * time.Hour,
			Slots:      8,
			SlotStep:   3 * time.Hour,
			TimeFormat: "01-02 15:00",
		}
	}
}

func computePercent(part, total int) float64 {
	if total <= 0 {
		return 100
	}
	v := (float64(part) / float64(total)) * 100
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return float64(int(v*10+0.5)) / 10
}

// handleAgentMetrics aggregates live KPI metrics, multi-dimension trend charts, and Top-10 Tool usage distribution for an Agent.
func (s *Server) handleAgentMetrics(w http.ResponseWriter, r *http.Request) {
	aid := r.PathValue("id")
	exists, allowed := s.canAccessAgent(r.Context(), aid)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "agent not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他部门专属智能体统计指标"})
		return
	}

	win := resolveMetricsRange(r.URL.Query().Get("range"))
	now := time.Now()
	since := now.Add(-win.Lookback)

	var sessionCount, traceCount, errorCount, totalTokens, dau, thumbsUp, thumbsDown int
	var totalCredits, totalCostUSD float64
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*), COUNT(DISTINCT user_id)
		FROM sessions WHERE agent_id=$1 AND created_at >= $2
	`, aid, since).Scan(&sessionCount, &dau)
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE status='error'),
		       COALESCE(SUM(tokens_used),0),
		       COALESCE(SUM(cost_credits),0),
		       COALESCE(SUM(cost_usd),0),
		       COUNT(*) FILTER (WHERE feedback_rating = 'up'),
		       COUNT(*) FILTER (WHERE feedback_rating = 'down')
		FROM traces WHERE agent_id=$1 AND created_at >= $2
	`, aid, since).Scan(&traceCount, &errorCount, &totalTokens, &totalCredits, &totalCostUSD, &thumbsUp, &thumbsDown)

	// Collect latencies for P50/P90/P99
	rows, _ := s.store.Pool.Query(r.Context(), `SELECT first_token_ms, duration_ms FROM traces WHERE agent_id=$1 AND created_at >= $2 ORDER BY created_at DESC LIMIT 300`, aid, since)
	var ttft, dur []int
	if rows != nil {
		for rows.Next() {
			var f, d int
			if rows.Scan(&f, &d) == nil {
				ttft = append(ttft, f)
				dur = append(dur, d)
			}
		}
		rows.Close()
	}

	// Top 10 tools from session_events
	toolRows, _ := s.store.Pool.Query(r.Context(), `
		SELECT e.content, COUNT(*) AS cnt
		FROM session_events e
		JOIN sessions s ON s.id = e.session_id
		WHERE s.agent_id=$1 AND e.event_type='tool_call' AND e.created_at >= $2
		GROUP BY e.content
		ORDER BY cnt DESC LIMIT 10
	`, aid, since)
	type toolStat struct {
		Name  string `json:"name"`
		Count int    `json:"count"`
	}
	topTools := make([]toolStat, 0)
	if toolRows != nil {
		for toolRows.Next() {
			var ts toolStat
			if toolRows.Scan(&ts.Name, &ts.Count) == nil {
				topTools = append(topTools, ts)
			}
		}
		toolRows.Close()
	}

	// Build multi-dimension trend slots across traffic / cost / latency / quality
	trend := make([]map[string]any, 0, win.Slots)
	for i := win.Slots - 1; i >= 0; i-- {
		slotEnd := now.Add(-time.Duration(i) * win.SlotStep)
		slotStart := slotEnd.Add(-win.SlotStep)
		var sc, tc, ec, slotTokens int
		var slotCredits, avgDur, avgTTFT float64
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM sessions WHERE agent_id=$1 AND created_at >= $2 AND created_at < $3`, aid, slotStart, slotEnd).Scan(&sc)
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE status='error'),
			       COALESCE(SUM(tokens_used),0),
			       COALESCE(SUM(cost_credits),0),
			       COALESCE(AVG(duration_ms),0),
			       COALESCE(AVG(first_token_ms),0)
			FROM traces WHERE agent_id=$1 AND created_at >= $2 AND created_at < $3
		`, aid, slotStart, slotEnd).Scan(&tc, &ec, &slotTokens, &slotCredits, &avgDur, &avgTTFT)
		trend = append(trend, map[string]any{
			"time":             slotEnd.Format(win.TimeFormat),
			"sessions":         sc,
			"traces":           tc,
			"errors":           ec,
			"tokens":           slotTokens,
			"credits":          float64(int(slotCredits*100+0.5)) / 100,
			"avg_duration_ms":  int(avgDur + 0.5),
			"avg_ttft_ms":      int(avgTTFT + 0.5),
			"success_rate_pct": computePercent(tc-ec, tc),
		})
	}

	// Runtime Experience Telemetry: loop depth, max-steps hits, context compaction savings,
	// loop guard interventions, sub-agent delegations, and HITL confirmation breakdown.
	var avgSteps float64
	var maxStepsHits, compactionCount, compactionSavedTokens, loopGuardHits, subagentCalls int
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT
			COALESCE(AVG(NULLIF((e.metadata->>'steps')::int, 0)), 0),
			COUNT(*) FILTER (WHERE COALESCE((e.metadata->>'max_steps_reached')::boolean, FALSE) = TRUE)
		FROM session_events e
		JOIN sessions s ON s.id = e.session_id
		WHERE s.agent_id=$1 AND e.event_type='message' AND e.created_at >= $2
	`, aid, since).Scan(&avgSteps, &maxStepsHits)
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT
			COUNT(*),
			COALESCE(SUM(COALESCE((e.metadata->>'saved_tokens')::int, 0)), 0)
		FROM session_events e
		JOIN sessions s ON s.id = e.session_id
		WHERE s.agent_id=$1 AND e.event_type='compaction' AND e.created_at >= $2
	`, aid, since).Scan(&compactionCount, &compactionSavedTokens)
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*)
		FROM session_events e
		JOIN sessions s ON s.id = e.session_id
		WHERE s.agent_id=$1 AND e.event_type='thinking'
		  AND COALESCE((e.metadata->>'loop_guard')::boolean, FALSE) = TRUE
		  AND e.created_at >= $2
	`, aid, since).Scan(&loopGuardHits)
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*)
		FROM session_events e
		JOIN sessions s ON s.id = e.session_id
		WHERE s.agent_id=$1 AND e.event_type='tool_call' AND e.content='delegate_subagent' AND e.created_at >= $2
	`, aid, since).Scan(&subagentCalls)

	var hitlTotal, hitlApproved, hitlRejected, hitlPending, hitlSkill, hitlBuiltin, hitlMCP int
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE status='approved'),
			COUNT(*) FILTER (WHERE status='rejected'),
			COUNT(*) FILTER (WHERE status='pending'),
			COUNT(*) FILTER (WHERE approval_kind='skill'),
			COUNT(*) FILTER (WHERE approval_kind='builtin_tool'),
			COUNT(*) FILTER (WHERE approval_kind='mcp')
		FROM approval_requests
		WHERE agent_id=$1 AND created_at >= $2
	`, aid, since).Scan(&hitlTotal, &hitlApproved, &hitlRejected, &hitlPending, &hitlSkill, &hitlBuiltin, &hitlMCP)

	var kvPromptTok, kvCachedTok int
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(SUM(b.prompt_tokens), 0), COALESCE(SUM(b.cached_tokens), 0)
		FROM billing_ledger b
		JOIN sessions s ON s.id = b.session_id
		WHERE s.agent_id=$1 AND b.tx_type='consumption' AND b.created_at >= $2
	`, aid, since).Scan(&kvPromptTok, &kvCachedTok)
	kvCacheHitPct := 0
	if kvPromptTok > 0 && kvCachedTok > 0 {
		kvCacheHitPct = min(100, (kvCachedTok*100)/kvPromptTok)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"agent_id": aid,
		"range":    win.Key,
		"kpi": map[string]any{
			"sessions":         sessionCount,
			"dau":              dau,
			"traces":           traceCount,
			"errors":           errorCount,
			"success_rate_pct": computePercent(traceCount-errorCount, traceCount),
			"thumbs_up":        thumbsUp,
			"thumbs_down":      thumbsDown,
			"satisfaction_pct": computePercent(thumbsUp, thumbsUp+thumbsDown),
			"tokens_used":      totalTokens,
			"credits_used":     totalCredits,
			"est_cny":          float64(int(totalCostUSD*7.2*100+0.5)) / 100,
			"ttft_p50_ms":      percentile(ttft, 50),
			"ttft_p90_ms":      percentile(ttft, 90),
			"ttft_p99_ms":      percentile(ttft, 99),
			"duration_p50_ms":  percentile(dur, 50),
			"duration_p90_ms":  percentile(dur, 90),
			"duration_p99_ms":  percentile(dur, 99),
		},
		"runtime_health": map[string]any{
			"avg_steps_per_turn":       float64(int(avgSteps*10+0.5)) / 10,
			"max_steps_hits":           maxStepsHits,
			"compaction_count":         compactionCount,
			"compaction_saved_tokens":  compactionSavedTokens,
			"kv_cache_hit_tokens":      kvCachedTok,
			"kv_cache_hit_pct":         kvCacheHitPct,
			"loop_guard_interventions": loopGuardHits,
			"subagent_delegations":     subagentCalls,
			"hitl_total":               hitlTotal,
			"hitl_approved":            hitlApproved,
			"hitl_rejected":            hitlRejected,
			"hitl_pending":             hitlPending,
			"hitl_skill_count":         hitlSkill,
			"hitl_builtin_count":       hitlBuiltin,
			"hitl_mcp_count":           hitlMCP,
		},
		"trend":     trend,
		"top_tools": topTools,
	})
}

func percentile(nums []int, p int) int {
	if len(nums) == 0 {
		return 0
	}
	cp := append([]int(nil), nums...)
	sort.Ints(cp)
	idx := (len(cp) * p) / 100
	if idx >= len(cp) {
		idx = len(cp) - 1
	}
	return cp[idx]
}

func (s *Server) handleListTraces(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	aid := r.URL.Query().Get("agent_id")
	sid := r.URL.Query().Get("session_id")
	tid := r.URL.Query().Get("trace_id")
	uid := r.URL.Query().Get("user_id")
	if !p.IsSuperAdmin() {
		uid = p.UserID
	}

	q := `
		SELECT t.id, t.session_id, COALESCE(t.agent_id,''), COALESCE(a.name,''), COALESCE(a.avatar_color,'#047857'),
		       COALESCE(t.version_tag,'V1.0'), COALESCE(t.model_id,''),
		       t.user_id, t.channel, t.input_text, t.output_text, t.status, t.duration_ms, t.first_token_ms,
		       t.prompt_tokens, t.completion_tokens, t.tokens_used, t.cost_usd, t.cost_credits,
		       COALESCE(t.feedback_rating,''), COALESCE(t.feedback_note,''),
		       CASE WHEN jsonb_typeof(t.spans)='array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(t.spans) sp WHERE sp->>'kind'='APPROVAL') ELSE FALSE END,
		       CASE WHEN jsonb_typeof(t.spans)='array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(t.spans) sp WHERE sp->>'kind'='SUBAGENT') ELSE FALSE END,
		       CASE WHEN jsonb_typeof(t.spans)='array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(t.spans) sp WHERE sp->>'kind'='COMPACTION') ELSE FALSE END,
		       CASE WHEN jsonb_typeof(t.spans)='array' THEN COALESCE((SELECT SUM(COALESCE((sp->>'cached_tokens')::int, 0)) FROM jsonb_array_elements(t.spans) sp), 0) ELSE 0 END,
		       t.created_at
		FROM traces t
		LEFT JOIN agents a ON a.id = t.agent_id
		WHERE 1=1
	`
	var args []any
	idx := 1
	if aid != "" {
		q += fmt.Sprintf(" AND t.agent_id=$%d", idx)
		args = append(args, aid)
		idx++
	}
	if sid != "" {
		q += fmt.Sprintf(" AND t.session_id ILIKE '%%' || $%d || '%%' ESCAPE '\\'", idx)
		args = append(args, escapeLikeLiteral(sid))
		idx++
	}
	if tid != "" {
		q += fmt.Sprintf(" AND t.id ILIKE '%%' || $%d || '%%' ESCAPE '\\'", idx)
		args = append(args, escapeLikeLiteral(tid))
		idx++
	}
	if uid != "" {
		if !p.IsSuperAdmin() {
			q += fmt.Sprintf(" AND t.user_id=$%d", idx)
			args = append(args, uid)
		} else {
			q += fmt.Sprintf(" AND t.user_id ILIKE '%%' || $%d || '%%' ESCAPE '\\'", idx)
			args = append(args, escapeLikeLiteral(uid))
		}
		idx++
	}
	q += " ORDER BY t.created_at DESC LIMIT 100"

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	var ttft, dur []int
	var totalCredits float64
	for rows.Next() {
		var id, sID, aID, aName, aColor, vTag, mID, uID, ch, inp, out, st, fbRate, fbNote string
		var durMs, ftMs, pTok, cTok, toks, cachedTok int
		var hasApproval, hasSubagent, hasCompaction bool
		var costUSD, cred float64
		var ts time.Time
		if rows.Scan(&id, &sID, &aID, &aName, &aColor, &vTag, &mID, &uID, &ch, &inp, &out, &st, &durMs, &ftMs, &pTok, &cTok, &toks, &costUSD, &cred, &fbRate, &fbNote, &hasApproval, &hasSubagent, &hasCompaction, &cachedTok, &ts) == nil {
			ttft = append(ttft, ftMs)
			dur = append(dur, durMs)
			totalCredits += cred
			items = append(items, map[string]any{
				"id": id, "session_id": sID, "agent_id": aID, "agent_name": aName, "agent_color": aColor,
				"version_tag": vTag, "model_id": mID,
				"user_id": uID, "channel": ch, "input_text": inp, "output_text": out, "status": st,
				"duration_ms": durMs, "first_token_ms": ftMs,
				"prompt_tokens": pTok, "completion_tokens": cTok, "cached_tokens": cachedTok, "tokens_used": toks,
				"has_approval": hasApproval, "has_subagent": hasSubagent, "has_compaction": hasCompaction,
				"cost_usd": costUSD, "cost_credits": cred,
				"feedback_rating": fbRate, "feedback_note": fbNote, "created_at": ts,
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"summary": map[string]any{
			"count":           len(items),
			"ttft_p50_ms":     percentile(ttft, 50),
			"ttft_p90_ms":     percentile(ttft, 90),
			"ttft_p99_ms":     percentile(ttft, 99),
			"duration_p50_ms": percentile(dur, 50),
			"duration_p90_ms": percentile(dur, 90),
			"duration_p99_ms": percentile(dur, 99),
			"credits_used":    totalCredits,
		},
	})
}

func (s *Server) handleGetTraceDetail(w http.ResponseWriter, r *http.Request) {
	tid := r.PathValue("id")
	var id, sID, aID, aName, vTag, mID, uID, ch, inp, out, st string
	var durMs, ftMs, pTok, cTok, toks, cachedTok int
	var costUSD, cred float64
	var spans json.RawMessage
	var ts time.Time
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT t.id, t.session_id, COALESCE(t.agent_id,''), COALESCE(a.name,''),
		       COALESCE(t.version_tag,'V1.0'), COALESCE(t.model_id,''),
		       t.user_id, t.channel, t.input_text, t.output_text, t.status, t.duration_ms, t.first_token_ms,
		       t.prompt_tokens, t.completion_tokens, t.tokens_used,
		       CASE WHEN jsonb_typeof(t.spans)='array' THEN COALESCE((SELECT SUM(COALESCE((sp->>'cached_tokens')::int, 0)) FROM jsonb_array_elements(t.spans) sp), 0) ELSE 0 END,
		       t.cost_usd, t.cost_credits, t.spans, t.created_at
		FROM traces t
		LEFT JOIN agents a ON a.id = t.agent_id
		WHERE t.id=$1
	`, tid).Scan(&id, &sID, &aID, &aName, &vTag, &mID, &uID, &ch, &inp, &out, &st, &durMs, &ftMs, &pTok, &cTok, &toks, &cachedTok, &costUSD, &cred, &spans, &ts)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "trace not found"})
		return
	}
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() && uID != p.UserID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他员工的对话追踪详情"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "session_id": sID, "agent_id": aID, "agent_name": aName,
		"version_tag": vTag, "model_id": mID,
		"user_id": uID, "channel": ch, "input_text": inp, "output_text": out, "status": st,
		"duration_ms": durMs, "first_token_ms": ftMs,
		"prompt_tokens": pTok, "completion_tokens": cTok, "cached_tokens": cachedTok, "tokens_used": toks,
		"cost_usd": costUSD, "cost_credits": cred, "spans": spans, "created_at": ts,
	})
}

func (s *Server) handleRotateCredential(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		SecretValue string `json:"secret_value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SecretValue == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "secret_value is required"})
		return
	}
	enc, err := s.vault.Encrypt(body.SecretValue)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_, err = s.store.Pool.Exec(r.Context(), `UPDATE credentials SET encrypted_payload=$2, status='active', rotated_at=NOW(), updated_at=NOW() WHERE id=$1`, id, enc)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "rotate_credential", "credential", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "masked_secret": crypto.Mask(body.SecretValue), "status": "rotated"})
}

func (s *Server) handleRunAutomationNow(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessAutomationTask(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "automation", id, map[string]any{"action": "run_automation"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权触发其他部门或超管专属的定时任务"})
		return
	}
	var aid, prompt string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(agent_id,''), prompt FROM automation_tasks WHERE id=$1`, id).Scan(&aid, &prompt); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "automation task not found"})
		return
	}
	var sid string
	if s.scheduler != nil {
		sid = s.scheduler.RunTaskBackground(id, aid, prompt)
	} else {
		sid = "sess-auto-" + uuid.NewString()[:6]
	}
	s.audit(r.Context(), r, "run_automation", "automation", id, map[string]any{"session_id": sid})
	writeJSON(w, http.StatusOK, map[string]any{"automation_id": id, "session_id": sid, "status": "running"})
}
