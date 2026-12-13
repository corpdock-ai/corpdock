package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// handleGetSessionContextStats returns real-time token breakdown, compaction status,
// and active runtime guardrails (max_iterations, approval_policy, trusted_tools) for a session.
func (s *Server) handleGetSessionContextStats(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他员工会话的上下文统计"})
		return
	}
	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "agent engine does not expose context stats"})
		return
	}
	p := PrincipalFromContext(r.Context())
	agentID := strings.TrimSpace(r.URL.Query().Get("agent_id"))
	modelID := strings.TrimSpace(r.URL.Query().Get("model_provider_id"))
	stats, err := eino.GetSessionContextStats(r.Context(), sid, agentID, modelID, p.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// handleCompactSession triggers manual on-demand LLM context compaction (`/compact`),
// persisting a structured 4-section memory checkpoint to PostgreSQL without dropping recent tail turns.
func (s *Server) handleCompactSession(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权压缩其他员工的私密会话"})
		return
	}
	var body struct {
		AgentID         string `json:"agent_id"`
		ModelProviderID string `json:"model_provider_id"`
		Focus           string `json:"focus"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "agent engine does not support compaction"})
		return
	}
	p := PrincipalFromContext(r.Context())
	res, err := eino.CompactSessionNow(r.Context(), sid, strings.TrimSpace(body.AgentID), strings.TrimSpace(body.ModelProviderID), p.UserID, strings.TrimSpace(body.Focus))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if res.Compacted {
		s.audit(r.Context(), r, "compact_session_context", "session", sid, map[string]any{
			"compacted_turns": res.CompactedTurns,
			"saved_tokens":    res.SavedTokens,
		})
	}
	writeJSON(w, http.StatusOK, res)
}

// handleUncompactSession losslessly undoes the most recent compaction checkpoint for a session,
// restoring verbatim earlier history back into the active LLM context window (Cline checkpoint safety pattern).
func (s *Server) handleUncompactSession(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权操作其他员工的私密会话"})
		return
	}
	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "agent engine does not support uncompact"})
		return
	}
	res, err := eino.UncompactSessionLast(r.Context(), sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if okUndo, _ := res["uncompacted"].(bool); okUndo {
		s.audit(r.Context(), r, "uncompact_session_context", "session", sid, res)
	}
	writeJSON(w, http.StatusOK, res)
}

// handleConfirmSessionAction allows the session owner (any role) to approve, session-trust, or reject
// in-chat confirmation prompts for built-in tools & skills in their OWN session.
// Enterprise MCP connector writes & quota top-ups remain strictly admin-gated via /api/v1/approvals/{id}/decision.
func (s *Server) handleConfirmSessionAction(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权操作其他员工会话的确认卡片"})
		return
	}
	var body struct {
		ApprovalID   string `json:"approval_id"`
		Approved     bool   `json:"approved"`
		TrustSession bool   `json:"trust_session"`
		Guidance     string `json:"guidance"`
		EditedArgs   string `json:"edited_args"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.ApprovalID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "approval_id is required"})
		return
	}

	var reqSessID, apprKind, toolName string
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT session_id, COALESCE(approval_kind,'mcp'), tool_name FROM approval_requests WHERE id=$1
	`, body.ApprovalID).Scan(&reqSessID, &apprKind, &toolName); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "确认单不存在"})
		return
	}
	if reqSessID != sid {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "确认单不属于当前会话"})
		return
	}
	p := PrincipalFromContext(r.Context())
	// Enterprise MCP write approvals & quota top-ups still require dept_admin+
	if (apprKind == "mcp" || toolName == "quota_topup_request") && !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "高危外部系统 MCP 写入与提额审批须由部门主管或超级管理员批准"})
		return
	}

	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "agent engine does not support confirmations"})
		return
	}
	reviewer := strings.TrimSpace(p.DisplayName)
	if reviewer == "" {
		reviewer = p.UserID
	}
	res, err := eino.ResolveApprovalWithOptions(r.Context(), body.ApprovalID, drivers.ApprovalDecisionOptions{
		Approved:     body.Approved,
		ReviewerID:   reviewer,
		TrustSession: body.TrustSession,
		Guidance:     body.Guidance,
		EditedArgs:   body.EditedArgs,
	})
	if err != nil {
		code := http.StatusInternalServerError
		if strings.Contains(err.Error(), "合法 JSON") {
			code = http.StatusBadRequest
		}
		writeJSON(w, code, map[string]string{"error": err.Error()})
		return
	}
	act := "confirm_session_tool_reject"
	if body.Approved {
		act = "confirm_session_tool_approve"
	}
	s.audit(r.Context(), r, act, "approval", body.ApprovalID, map[string]any{
		"session_id":    sid,
		"approval_kind": apprKind,
		"tool_name":     toolName,
		"trust_session": body.TrustSession,
	})
	writeJSON(w, http.StatusOK, res)
}

// handleResetSessionTrustedTools clears all session-scoped "allow for this session" tool/skill approvals.
func (s *Server) handleResetSessionTrustedTools(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权重置其他员工会话的信任工具名单"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `UPDATE sessions SET trusted_tools='{}', updated_at=NOW() WHERE id=$1`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"session_id": sid, "trusted_tools": []string{}, "status": "cleared"})
}

// handleUpdateSessionPinnedInstructions saves or clears session-scoped pinned working rules (/pin)
// that are injected into the system prompt on every turn and survive context compaction intact.
func (s *Server) handleUpdateSessionPinnedInstructions(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他员工会话的固定规则"})
		return
	}
	var body struct {
		PinnedInstructions string `json:"pinned_instructions"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	pinned := strings.TrimSpace(body.PinnedInstructions)
	if r := []rune(pinned); len(r) > 2000 {
		pinned = string(r[:2000])
	}
	_, err := s.store.Pool.Exec(r.Context(), `UPDATE sessions SET pinned_instructions=$2, updated_at=NOW() WHERE id=$1`, sid, pinned)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_session_pinned_rules", "session", sid, map[string]any{"length": len([]rune(pinned))})
	writeJSON(w, http.StatusOK, map[string]any{"session_id": sid, "pinned_instructions": pinned})
}

// handleSessionDebugBundle exports a zero-secret forensic runtime diagnostic snapshot of a session
// (context window stats, tool call timeline with latencies, HITL decisions, loop guard interventions,
// and compaction checkpoints) for rapid Agent troubleshooting without exposing credentials.
func (s *Server) handleSessionDebugBundle(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权导出其他员工会话的运行诊断包"})
		return
	}
	p := PrincipalFromContext(r.Context())
	var ctxStats any
	if eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine); ok {
		if st, err := eino.GetSessionContextStats(r.Context(), sid, r.URL.Query().Get("agent_id"), r.URL.Query().Get("model_provider_id"), p.UserID); err == nil {
			ctxStats = st
		}
	}

	toolTimeline := make([]map[string]any, 0)
	compactions := make([]map[string]any, 0)
	totalEvents, toolCalls, loopGuardHits, subagentCalls := 0, 0, 0, 0

	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT seq, event_type, content, metadata, created_at
		FROM session_events WHERE session_id=$1 ORDER BY seq ASC
	`, sid); err == nil {
		defer rows.Close()
		for rows.Next() {
			var seq int
			var et, content string
			var rawMeta json.RawMessage
			var ts time.Time
			if rows.Scan(&seq, &et, &content, &rawMeta, &ts) != nil {
				continue
			}
			totalEvents++
			var meta map[string]any
			_ = json.Unmarshal(rawMeta, &meta)
			switch et {
			case "tool_call":
				toolCalls++
				if content == "delegate_subagent" {
					subagentCalls++
				}
				toolTimeline = append(toolTimeline, map[string]any{
					"seq": seq, "event": "tool_call", "tool": content, "step": meta["step"], "parallel": meta["parallel"], "timestamp": ts,
				})
			case "tool_result":
				toolTimeline = append(toolTimeline, map[string]any{
					"seq": seq, "event": "tool_result", "tool": meta["tool"], "duration_ms": meta["duration_ms"], "result_chars": len([]rune(content)), "timestamp": ts,
				})
			case "thinking":
				if lg, _ := meta["loop_guard"].(bool); lg {
					loopGuardHits++
				}
			case "compaction":
				compactions = append(compactions, map[string]any{
					"seq": seq, "mode": meta["mode"], "compacted_turns": meta["compacted_turns"], "saved_tokens": meta["saved_tokens"], "timestamp": ts,
				})
			}
		}
	}

	approvals := make([]map[string]any, 0)
	if aRows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, tool_name, COALESCE(approval_kind,'mcp'), COALESCE(skill_slug,''), status, COALESCE(trust_session,FALSE), created_at, resolved_at
		FROM approval_requests WHERE session_id=$1 ORDER BY created_at ASC
	`, sid); err == nil {
		defer aRows.Close()
		for aRows.Next() {
			var id, tn, kind, slug, st string
			var trust bool
			var created time.Time
			var resolved *time.Time
			if aRows.Scan(&id, &tn, &kind, &slug, &st, &trust, &created, &resolved) == nil {
				approvals = append(approvals, map[string]any{
					"id": id, "tool_name": tn, "approval_kind": kind, "skill_slug": slug,
					"status": st, "trust_session": trust, "created_at": created, "resolved_at": resolved,
				})
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"session_id":    sid,
		"exported_at":   time.Now().UTC().Format(time.RFC3339),
		"zero_secret":   true,
		"context_stats": ctxStats,
		"summary": map[string]any{
			"total_events":             totalEvents,
			"tool_calls":               toolCalls,
			"compactions":              len(compactions),
			"approvals":                len(approvals),
			"loop_guard_interventions": loopGuardHits,
			"subagent_delegations":     subagentCalls,
		},
		"tool_timeline": toolTimeline,
		"approvals":     approvals,
		"compactions":   compactions,
	})
}
