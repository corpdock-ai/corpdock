package api

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/google/uuid"
)

func (s *Server) handleCreateQuotaRequest(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if strings.TrimSpace(p.UserID) == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	var body struct {
		AddUSD float64 `json:"add_usd"`
		Reason string  `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的提额申请参数"})
		return
	}
	if math.IsNaN(body.AddUSD) || math.IsInf(body.AddUSD, 0) || body.AddUSD < 1 || body.AddUSD > 500 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次申请临时提额范围需在 $1 ～ $500 之间"})
		return
	}
	reason := strings.TrimSpace(body.Reason)
	if len([]rune(reason)) < 2 || len([]rune(reason)) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请填写 2～200 字的提额申请说明（如：本周大客户标书冲刺）"})
		return
	}
	addUSD := math.Round(body.AddUSD*100) / 100

	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}

	// Prevent duplicate spam: max 1 pending quota top-up per employee
	var pendingCount int
	_ = s.store.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM approval_requests
		WHERE user_id = $1 AND tool_name = 'quota_topup_request' AND status = 'pending'
	`, p.UserID).Scan(&pendingCount)
	if pendingCount > 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "您已有一条待审批的提额申请，请等待管理员处理后再提交"})
		return
	}

	var curBudget float64
	_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(monthly_budget_usd, 10) FROM users WHERE id = $1`, p.UserID).Scan(&curBudget)

	reqID := "appr-quota-" + uuid.NewString()[:8]
	argsPayload, _ := json.Marshal(map[string]any{
		"requested_add_usd":  addUSD,
		"current_budget_usd": curBudget,
		"target_budget_usd":  math.Round((curBudget+addUSD)*100) / 100,
		"reason":             reason,
		"requester_name":     p.DisplayName,
		"department_name":    p.DepartmentName,
	})

	_, err := s.store.Pool.Exec(ctx, `
		INSERT INTO approval_requests (id, session_id, agent_id, user_id, connector_id, tool_name, tool_args, status)
		VALUES ($1, $2, '', $3, 'billing-quota', 'quota_topup_request', $4, 'pending')
	`, reqID, "quota-"+p.UserID, p.UserID, string(argsPayload))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "提交提额审批失败：" + err.Error()})
		return
	}

	s.audit(ctx, r, "request_quota_topup", "approval", reqID, map[string]any{
		"requested_add_usd":  addUSD,
		"current_budget_usd": curBudget,
		"reason":             reason,
	})

	// Notify admins via configured IM outbound webhook (async, non-blocking)
	mdBody := fmt.Sprintf("**申请人**：%s（%s）\n**申请提额**：`+$%.2f`（当前上限 $%.2f → 预计 $%.2f）\n**申请理由**：%s\n**审批单号**：`%s`",
		p.DisplayName, p.DepartmentName, addUSD, curBudget, curBudget+addUSD, reason, reqID)
	go gov.BroadcastIMNotification(context.Background(), s.store, s.vault, gov.IMOutboundMessage{
		Title:        fmt.Sprintf("员工临时提额申请 · +$%.0f", addUSD),
		Status:       "pending",
		Source:       "approval",
		MarkdownBody: mdBody,
		MetaLines:    []string{"前往 CorpDock 审批收件箱一键批准即可自动生效"},
	})

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":                 reqID,
		"status":             "pending",
		"requested_add_usd":  addUSD,
		"current_budget_usd": curBudget,
		"reason":             reason,
	})
}

func (s *Server) handleListMyQuotaRequests(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"items": []any{}})
		return
	}
	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, tool_args, status, COALESCE(reviewer_id,''), COALESCE(tool_output,''), created_at, resolved_at
		FROM approval_requests
		WHERE user_id = $1 AND tool_name = 'quota_topup_request'
		ORDER BY created_at DESC LIMIT 10
	`, p.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, argsRaw, status, reviewer, out string
		var createdAt time.Time
		var resolvedAt *time.Time
		if rows.Scan(&id, &argsRaw, &status, &reviewer, &out, &createdAt, &resolvedAt) == nil {
			var parsed map[string]any
			_ = json.Unmarshal([]byte(argsRaw), &parsed)
			item := map[string]any{
				"id":                id,
				"status":            status,
				"reviewer_id":       reviewer,
				"output":            out,
				"requested_add_usd": parsed["requested_add_usd"],
				"reason":            parsed["reason"],
				"created_at":        createdAt,
			}
			if resolvedAt != nil {
				item["resolved_at"] = *resolvedAt
			}
			items = append(items, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
