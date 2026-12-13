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
		AddUSD     float64 `json:"add_usd"`
		AddCredits float64 `json:"add_credits"`
		Reason     string  `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的提额申请参数"})
		return
	}
	creditsPerUSD := 1000.0
	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
	}
	rawAddUSD := body.AddUSD
	if rawAddUSD <= 0 && body.AddCredits > 0 {
		rawAddUSD = body.AddCredits / creditsPerUSD
	}
	if math.IsNaN(rawAddUSD) || math.IsInf(rawAddUSD, 0) || rawAddUSD < 1 || rawAddUSD > 500 {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": fmt.Sprintf("单次申请临时提额范围需在 %.0f ～ %.0f 积分之间", 1*creditsPerUSD, 500*creditsPerUSD),
		})
		return
	}
	reason := strings.TrimSpace(body.Reason)
	if len([]rune(reason)) < 2 || len([]rune(reason)) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请填写 2～200 字的提额申请说明（如：本周大客户标书冲刺）"})
		return
	}
	addUSD := math.Round(rawAddUSD*100) / 100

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

	addCredits := math.Round(addUSD * creditsPerUSD)
	curCredits := math.Round(curBudget * creditsPerUSD)
	targetCredits := math.Round((curBudget + addUSD) * creditsPerUSD)

	// Notify admins via configured IM outbound webhook (async, non-blocking)
	mdBody := fmt.Sprintf("**申请人**：%s（%s）\n**申请提额**：`+%.0f 积分`（当前上限 %.0f 积分 → 预计 %.0f 积分）\n**申请理由**：%s\n**审批单号**：`%s`",
		p.DisplayName, p.DepartmentName, addCredits, curCredits, targetCredits, reason, reqID)
	go gov.BroadcastIMNotification(context.Background(), s.store, s.vault, gov.IMOutboundMessage{
		Title:        fmt.Sprintf("员工临时提额申请 · +%.0f 积分", addCredits),
		Status:       "pending",
		Source:       "approval",
		MarkdownBody: mdBody,
		MetaLines:    []string{"前往 CorpDock 审批收件箱一键批准即可自动生效"},
	})

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":                     reqID,
		"status":                 "pending",
		"requested_add_usd":      addUSD,
		"requested_add_credits":  addCredits,
		"current_budget_usd":     curBudget,
		"current_budget_credits": curCredits,
		"reason":                 reason,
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

func computeBudgetSummary(budgetUSD, usedUSD float64) (remainingUSD float64, usagePct float64) {
	if budgetUSD < 0 {
		budgetUSD = 0
	}
	if usedUSD < 0 {
		usedUSD = 0
	}
	rem := budgetUSD - usedUSD
	if rem < 0 {
		rem = 0
	}
	remainingUSD = math.Round(rem*10000) / 10000
	if budgetUSD <= 0 {
		usagePct = 0
		return
	}
	pct := (usedUSD / budgetUSD) * 100
	if pct > 100 {
		pct = 100
	}
	usagePct = math.Round(pct*10) / 10
	return
}

// handleMyUsageSummary returns the authenticated employee's personal monthly budget,
// remaining quota, and 30-day AI usage counters for the Employee Portal.
func (s *Server) handleMyUsageSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if strings.TrimSpace(p.UserID) == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	var budgetUSD, usedUSD float64
	var sessions30d, queries30d, pendingQuota int
	var tokens30d int64
	creditsPerUSD := 1000.0

	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(monthly_budget_usd, 10), COALESCE(used_budget_usd, 0)
			FROM users WHERE id = $1
		`, p.UserID).Scan(&budgetUSD, &usedUSD)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FROM sessions WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
		`, p.UserID).Scan(&sessions30d)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*), COALESCE(SUM(tokens_used), 0)
			FROM traces WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
		`, p.UserID).Scan(&queries30d, &tokens30d)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FROM approval_requests
			WHERE user_id = $1 AND tool_name = 'quota_topup_request' AND status = 'pending'
		`, p.UserID).Scan(&pendingQuota)
	}

	remUSD, usagePct := computeBudgetSummary(budgetUSD, usedUSD)
	writeJSON(w, http.StatusOK, map[string]any{
		"user_id":                p.UserID,
		"display_name":           p.DisplayName,
		"department_name":        p.DepartmentName,
		"role":                   p.Role,
		"credits_per_usd":        creditsPerUSD,
		"monthly_budget_usd":     math.Round(budgetUSD*100) / 100,
		"used_budget_usd":        math.Round(usedUSD*10000) / 10000,
		"remaining_usd":          remUSD,
		"monthly_budget_credits": math.Round(budgetUSD * creditsPerUSD),
		"used_budget_credits":    math.Round(usedUSD*creditsPerUSD*100) / 100,
		"remaining_credits":      math.Round(remUSD*creditsPerUSD*100) / 100,
		"usage_pct":              usagePct,
		"sessions_30d":           sessions30d,
		"queries_30d":            queries30d,
		"tokens_30d":             tokens30d,
		"pending_quota_requests": pendingQuota,
	})
}
