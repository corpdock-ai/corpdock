package api

import (
	"encoding/json"
	"net/http"
	"strings"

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
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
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
