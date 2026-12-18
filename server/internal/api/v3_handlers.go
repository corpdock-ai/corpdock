package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/observability"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== 1. ENTERPRISE BILLING & CREDITS ====================

func (s *Server) handleBillingSummary(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	deptScope := ""
	if !p.IsSuperAdmin() && p.DepartmentID != "" {
		deptScope = p.DepartmentID
	}

	wallet := map[string]any{
		"id":                      "wallet-default",
		"name":                    "企业主积分池",
		"balance_credits":         0.0,
		"total_recharged_credits": 0.0,
		"total_consumed_credits":  0.0,
		"credits_per_usd":         1000.0,
		"low_balance_alert":       500.0,
	}
	var wID, wName string
	var bal, rech, cons, rate, alert float64
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT id, name, balance_credits, total_recharged_credits, total_consumed_credits, credits_per_usd, low_balance_alert
		FROM enterprise_wallets WHERE id='wallet-default'
	`).Scan(&wID, &wName, &bal, &rech, &cons, &rate, &alert); err == nil {
		wallet = map[string]any{
			"id": wID, "name": wName, "balance_credits": bal,
			"total_recharged_credits": rech, "total_consumed_credits": cons,
			"credits_per_usd": rate, "low_balance_alert": alert,
		}
	}

	var totPrompt, totComp, totCached, totTok int
	var totUSD, totCred float64
	if deptScope == "" {
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(SUM(prompt_tokens),0), COALESCE(SUM(completion_tokens),0),
			       COALESCE(SUM(cached_tokens),0), COALESCE(SUM(total_tokens),0),
			       COALESCE(SUM(cost_usd),0), COALESCE(SUM(-credits_delta),0)
			FROM billing_ledger WHERE tx_type='consumption'
		`).Scan(&totPrompt, &totComp, &totCached, &totTok, &totUSD, &totCred)
	} else {
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(SUM(prompt_tokens),0), COALESCE(SUM(completion_tokens),0),
			       COALESCE(SUM(cached_tokens),0), COALESCE(SUM(total_tokens),0),
			       COALESCE(SUM(cost_usd),0), COALESCE(SUM(-credits_delta),0)
			FROM billing_ledger WHERE tx_type='consumption' AND department_id=$1
		`, deptScope).Scan(&totPrompt, &totComp, &totCached, &totTok, &totUSD, &totCred)
	}
	cacheHitPct := 0
	if totPrompt > 0 && totCached > 0 {
		cacheHitPct = min(100, (totCached*100)/totPrompt)
	}

	// Breakdown by User
	byUser := make([]map[string]any, 0)
	{
		userSQL := `
			SELECT u.id, u.display_name, COALESCE(d.name,'总公司'), u.monthly_budget_usd, u.used_budget_usd,
			       COALESCE(SUM(l.total_tokens),0), COALESCE(SUM(-l.credits_delta),0)
			FROM users u
			LEFT JOIN departments d ON d.id = u.department_id
			LEFT JOIN billing_ledger l ON l.user_id = u.id AND l.tx_type='consumption'
		`
		var userArgs []any
		if deptScope != "" {
			userSQL += ` WHERE u.department_id = $1`
			userArgs = append(userArgs, deptScope)
		}
		userSQL += ` GROUP BY u.id, u.display_name, d.name, u.monthly_budget_usd, u.used_budget_usd ORDER BY u.used_budget_usd DESC`
		if rows, err := s.store.Pool.Query(r.Context(), userSQL, userArgs...); err == nil {
			for rows.Next() {
				var uid, uname, dname string
				var budget, used, cred float64
				var toks int
				if rows.Scan(&uid, &uname, &dname, &budget, &used, &toks, &cred) == nil {
					byUser = append(byUser, map[string]any{
						"user_id": uid, "display_name": uname, "department_name": dname,
						"monthly_budget_usd": budget, "used_budget_usd": used,
						"total_tokens": toks, "credits_used": cred,
					})
				}
			}
			rows.Close()
		}
	}

	// Breakdown by Model
	byModel := make([]map[string]any, 0)
	{
		modelSQL := `
			SELECT COALESCE(NULLIF(model_id,''), 'unknown'), COUNT(*), COALESCE(SUM(prompt_tokens),0),
			       COALESCE(SUM(completion_tokens),0), COALESCE(SUM(cost_usd),0), COALESCE(SUM(-credits_delta),0)
			FROM billing_ledger WHERE tx_type='consumption'
		`
		var modelArgs []any
		if deptScope != "" {
			modelSQL += ` AND department_id = $1`
			modelArgs = append(modelArgs, deptScope)
		}
		modelSQL += ` GROUP BY 1 ORDER BY 5 DESC`
		if rows, err := s.store.Pool.Query(r.Context(), modelSQL, modelArgs...); err == nil {
			for rows.Next() {
				var mid string
				var cnt, pt, ct int
				var usd, cred float64
				if rows.Scan(&mid, &cnt, &pt, &ct, &usd, &cred) == nil {
					byModel = append(byModel, map[string]any{
						"model_id": mid, "calls": cnt, "prompt_tokens": pt,
						"completion_tokens": ct, "cost_usd": usd, "credits_used": cred,
					})
				}
			}
			rows.Close()
		}
	}

	// Recent immutable ledger
	ledger := make([]map[string]any, 0)
	{
		ledSQL := `
			SELECT l.id, l.tx_type, l.trace_id, l.session_id, l.user_id, COALESCE(u.display_name, l.user_id),
			       l.agent_id, l.model_id, l.prompt_tokens, l.completion_tokens, l.total_tokens,
			       l.cost_usd, l.credits_delta, l.balance_after, l.note, l.created_at
			FROM billing_ledger l
			LEFT JOIN users u ON u.id = l.user_id
		`
		var ledArgs []any
		if deptScope != "" {
			ledSQL += ` WHERE l.department_id = $1`
			ledArgs = append(ledArgs, deptScope)
		}
		ledSQL += ` ORDER BY l.created_at DESC LIMIT 80`
		if rows, err := s.store.Pool.Query(r.Context(), ledSQL, ledArgs...); err == nil {
			for rows.Next() {
				var id, txType, tid, sid, uid, uname, aid, mid, note string
				var pt, ct, tt int
				var usd, delta, balAfter float64
				var ts time.Time
				if rows.Scan(&id, &txType, &tid, &sid, &uid, &uname, &aid, &mid, &pt, &ct, &tt, &usd, &delta, &balAfter, &note, &ts) == nil {
					ledger = append(ledger, map[string]any{
						"id": id, "tx_type": txType, "trace_id": tid, "session_id": sid,
						"user_id": uid, "user_name": uname, "agent_id": aid, "model_id": mid,
						"prompt_tokens": pt, "completion_tokens": ct, "total_tokens": tt,
						"cost_usd": usd, "credits_delta": delta, "balance_after": balAfter,
						"note": note, "created_at": ts,
					})
				}
			}
			rows.Close()
		}
	}

	// Breakdown by Department (v0.1.24 Cost Governance, scoped for dept_admin)
	byDept := make([]map[string]any, 0)
	{
		deptSQL := `
			SELECT d.id, d.name,
			       COUNT(DISTINCT u.id) AS member_count,
			       COALESCE(SUM(u.monthly_budget_usd), 0) AS dept_budget_usd,
			       COALESCE(SUM(u.used_budget_usd), 0) AS dept_used_usd,
			       COALESCE((SELECT SUM(l.total_tokens) FROM billing_ledger l WHERE l.tx_type='consumption' AND l.department_id=d.id), 0) AS total_tokens,
			       COALESCE((SELECT SUM(-l.credits_delta) FROM billing_ledger l WHERE l.tx_type='consumption' AND l.department_id=d.id), 0) AS credits_used
			FROM departments d
			LEFT JOIN users u ON u.department_id = d.id
		`
		var deptArgs []any
		if deptScope != "" {
			deptSQL += ` WHERE d.id = $1`
			deptArgs = append(deptArgs, deptScope)
		}
		deptSQL += ` GROUP BY d.id, d.name ORDER BY dept_used_usd DESC, d.name ASC`
		if rows, err := s.store.Pool.Query(r.Context(), deptSQL, deptArgs...); err == nil {
			for rows.Next() {
				var did, dname string
				var members, toks int
				var bUSD, uUSD, cred float64
				if rows.Scan(&did, &dname, &members, &bUSD, &uUSD, &toks, &cred) == nil {
					byDept = append(byDept, map[string]any{
						"department_id": did, "department_name": dname,
						"member_count": members, "monthly_budget_usd": bUSD,
						"used_budget_usd": uUSD, "total_tokens": toks, "credits_used": cred,
					})
				}
			}
			rows.Close()
		}
	}

	// Daily consumption trend (last 14 days)
	dailyTrend := make([]map[string]any, 0)
	{
		trendSQL := `
			SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS day,
			       COUNT(*) AS calls,
			       COALESCE(SUM(total_tokens), 0) AS total_tokens,
			       COALESCE(SUM(cost_usd), 0) AS cost_usd,
			       COALESCE(SUM(-credits_delta), 0) AS credits_used
			FROM billing_ledger
			WHERE tx_type='consumption' AND created_at >= NOW() - INTERVAL '14 days'
		`
		var trendArgs []any
		if deptScope != "" {
			trendSQL += ` AND department_id = $1`
			trendArgs = append(trendArgs, deptScope)
		}
		trendSQL += ` GROUP BY 1 ORDER BY 1 ASC`
		if rows, err := s.store.Pool.Query(r.Context(), trendSQL, trendArgs...); err == nil {
			for rows.Next() {
				var day string
				var calls, toks int
				var usd, cred float64
				if rows.Scan(&day, &calls, &toks, &usd, &cred) == nil {
					dailyTrend = append(dailyTrend, map[string]any{
						"day": day, "calls": calls, "total_tokens": toks, "cost_usd": usd, "credits_used": cred,
					})
				}
			}
			rows.Close()
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"wallet": wallet,
		"totals": map[string]any{
			"prompt_tokens":     totPrompt,
			"completion_tokens": totComp,
			"cached_tokens":     totCached,
			"cache_hit_pct":     cacheHitPct,
			"total_tokens":      totTok,
			"cost_usd":          totUSD,
			"credits_consumed":  totCred,
		},
		"by_user":       byUser,
		"by_department": byDept,
		"by_model":      byModel,
		"daily_trend":   dailyTrend,
		"ledger":        ledger,
	})
}

func (s *Server) handleBillingRecharge(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AmountCredits float64 `json:"amount_credits"`
		Note          string  `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || math.IsNaN(body.AmountCredits) || math.IsInf(body.AmountCredits, 0) || body.AmountCredits <= 0 || body.AmountCredits > 100_000_000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "充值积分必须是大于 0 且不超过 1 亿的有效数值"})
		return
	}
	p := PrincipalFromContext(r.Context())
	bal, err := s.billing.Recharge(r.Context(), body.AmountCredits, p.UserID, body.Note)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "billing_recharge", "wallet", "wallet-default", map[string]any{"amount_credits": body.AmountCredits, "balance_after": bal})
	writeJSON(w, http.StatusOK, map[string]any{"balance_credits": bal, "status": "recharged"})
}

func (s *Server) handleBillingResetMonthlyBudgets(w http.ResponseWriter, r *http.Request) {
	var body struct {
		UserID string `json:"user_id"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	affected, err := s.billing.ResetMonthlyBudgets(r.Context(), body.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "reset_monthly_budgets", "billing", firstNonEmptyLocal(body.UserID, "all_users"), map[string]any{"affected_users": affected})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "affected_users": affected})
}

func (s *Server) handleBillingSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CreditsPerUSD   float64 `json:"credits_per_usd"`
		LowBalanceAlert float64 `json:"low_balance_alert"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil ||
		math.IsNaN(body.CreditsPerUSD) || math.IsInf(body.CreditsPerUSD, 0) || body.CreditsPerUSD < 1 || body.CreditsPerUSD > 100_000 ||
		math.IsNaN(body.LowBalanceAlert) || math.IsInf(body.LowBalanceAlert, 0) || body.LowBalanceAlert < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "汇率需在 1~100000 之间且低水位预警值不能为负数"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE enterprise_wallets SET credits_per_usd=$1, low_balance_alert=$2, updated_at=NOW() WHERE id='wallet-default'
	`, body.CreditsPerUSD, body.LowBalanceAlert)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_billing_settings", "wallet", "wallet-default", map[string]any{"credits_per_usd": body.CreditsPerUSD})
	writeJSON(w, http.StatusOK, map[string]any{"status": "updated"})
}

// ==================== 2. REAL MCP CONNECTOR SYNC, PROBE & TEST ====================

func (s *Server) handleProbeConnector(w http.ResponseWriter, r *http.Request) {
	var body struct {
		EndpointURL  string `json:"endpoint_url"`
		CredentialID string `json:"credential_id"`
		TimeoutSec   int    `json:"timeout_sec"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.EndpointURL) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "endpoint_url is required"})
		return
	}
	endpoint := strings.TrimSpace(body.EndpointURL)
	if err := security.ValidateServiceEndpointURL(endpoint); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	token := ""
	if strings.TrimSpace(body.CredentialID) != "" && s.store != nil && s.vault != nil {
		var encCred string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(encrypted_payload,'') FROM credentials WHERE id=$1`, strings.TrimSpace(body.CredentialID)).Scan(&encCred); err == nil && encCred != "" {
			token, _ = s.vault.Decrypt(encCred)
		}
	}
	timeout := 8 * time.Second
	if body.TimeoutSec >= 2 && body.TimeoutSec <= 25 {
		timeout = time.Duration(body.TimeoutSec) * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()

	start := time.Now()
	client := drivers.NewMCPClient(endpoint, token)
	client.HTTP.Timeout = timeout
	serverInfo, initErr := client.Initialize(ctx)
	tools, err := client.ListTools(ctx)
	latencyMs := time.Since(start).Milliseconds()
	if err != nil {
		errMsg := err.Error()
		if initErr != nil {
			errMsg = initErr.Error()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         false,
			"error":      errMsg,
			"latency_ms": latencyMs,
			"tools":      []any{},
			"count":      0,
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"server":     serverInfo,
		"tools":      tools,
		"count":      len(tools),
		"latency_ms": latencyMs,
	})
}

func (s *Server) handleSyncConnector(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessConnector(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权同步其他部门专属 MCP 连接器"})
		return
	}
	var endpoint, encCred, authScope string
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT c.endpoint_url, COALESCE(cr.encrypted_payload,''), COALESCE(c.auth_scope,'enterprise')
		FROM connectors c
		LEFT JOIN credentials cr ON cr.id = c.credential_id
		WHERE c.id=$1
	`, id).Scan(&endpoint, &encCred, &authScope); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if err := security.ValidateServiceEndpointURL(endpoint); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	token := ""
	if authScope == "personal" {
		p := PrincipalFromContext(r.Context())
		var personalEnc string
		if err := s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(encrypted_token,'') FROM user_connector_credentials
			WHERE user_id=$1 AND connector_id=$2 AND status='active'
		`, p.UserID, id).Scan(&personalEnc); err == nil && personalEnc != "" {
			token, _ = s.vault.Decrypt(personalEnc)
		}
	} else if encCred != "" {
		token, _ = s.vault.Decrypt(encCred)
	}
	start := time.Now()
	client := drivers.NewMCPClient(endpoint, token)
	serverInfo, initErr := client.Initialize(r.Context())
	tools, err := client.ListTools(r.Context())
	latencyMs := time.Since(start).Milliseconds()
	if err != nil {
		errMsg := err.Error()
		if initErr != nil {
			errMsg = initErr.Error()
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE connectors SET last_status='offline', last_error=$2, last_synced_at=NOW() WHERE id=$1`, id, errMsg)
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": errMsg, "tools": []any{}, "latency_ms": latencyMs})
		return
	}
	toolsJSON, _ := json.Marshal(tools)
	_, _ = s.store.Pool.Exec(r.Context(), `
		UPDATE connectors SET discovered_tools=$2::jsonb, last_status='online', last_error='', last_synced_at=NOW() WHERE id=$1
	`, id, string(toolsJSON))
	s.audit(r.Context(), r, "sync_mcp_connector", "connector", id, map[string]any{"server": serverInfo, "tools_count": len(tools), "latency_ms": latencyMs})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "server": serverInfo, "tools": tools, "count": len(tools), "latency_ms": latencyMs})
}

func (s *Server) handleCallConnectorTool(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessConnector(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权调用其他部门专属 MCP 连接器工具"})
		return
	}
	var body struct {
		ToolName  string         `json:"tool_name"`
		Arguments map[string]any `json:"arguments"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ToolName == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "tool_name is required"})
		return
	}
	var endpoint, encCred, authScope string
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT c.endpoint_url, COALESCE(cr.encrypted_payload,''), COALESCE(c.auth_scope,'enterprise')
		FROM connectors c LEFT JOIN credentials cr ON cr.id = c.credential_id WHERE c.id=$1
	`, id).Scan(&endpoint, &encCred, &authScope); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if err := security.ValidateServiceEndpointURL(endpoint); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	token := ""
	if authScope == "personal" {
		p := PrincipalFromContext(r.Context())
		var personalEnc string
		if err := s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(encrypted_token,'') FROM user_connector_credentials
			WHERE user_id=$1 AND connector_id=$2 AND status='active'
		`, p.UserID, id).Scan(&personalEnc); err != nil || personalEnc == "" {
			writeJSON(w, http.StatusOK, map[string]any{
				"ok":    false,
				"error": "该连接器为「个人独立授权」模式，您尚未绑定个人 Token/凭证。请先点击连接器卡片上的「绑定个人凭证」完成授权后再试调。",
			})
			return
		}
		token, _ = s.vault.Decrypt(personalEnc)
	} else if encCred != "" {
		token, _ = s.vault.Decrypt(encCred)
	}
	out, err := drivers.NewMCPClient(endpoint, token).CallTool(r.Context(), body.ToolName, body.Arguments)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "output": out})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}

// ==================== 3. HITL APPROVAL QUEUE ====================

func (s *Server) handleListApprovals(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
	q := `
		SELECT a.id, a.session_id, a.agent_id, a.user_id,
		       COALESCE(u.display_name, a.user_id), COALESCE(d.name, '总公司（全员）'),
		       a.connector_id, COALESCE(c.name, a.connector_id),
		       a.tool_name, a.tool_args, a.status, a.reviewer_id, a.tool_output, a.created_at, a.resolved_at,
		       COALESCE(a.approval_kind, 'mcp'), COALESCE(a.skill_slug, ''), COALESCE(a.reason, ''), COALESCE(a.trust_session, FALSE)
		FROM approval_requests a
		LEFT JOIN connectors c ON c.id = a.connector_id
		LEFT JOIN users u ON u.id = a.user_id
		LEFT JOIN departments d ON d.id = u.department_id
		WHERE 1=1
	`
	var args []any
	idx := 1
	if !p.IsDeptOrSuperAdmin() {
		q += fmt.Sprintf(" AND a.user_id = $%d", idx)
		args = append(args, p.UserID)
		idx++
	} else if !p.IsSuperAdmin() {
		q += fmt.Sprintf(" AND (u.department_id = $%d OR a.user_id = $%d)", idx, idx+1)
		args = append(args, p.DepartmentID, p.UserID)
		idx += 2
	}
	if statusFilter != "" {
		q += fmt.Sprintf(" AND a.status = $%d", idx)
		args = append(args, statusFilter)
		idx++
	}
	q += " ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC LIMIT 60"

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	pendingCnt := 0
	for rows.Next() {
		var id, sid, aid, uid, reqName, deptName, cid, cname, tname, targs, st, rev, out string
		var kind, skillSlug, reason string
		var trustSession bool
		var created time.Time
		var resolved *time.Time
		if rows.Scan(&id, &sid, &aid, &uid, &reqName, &deptName, &cid, &cname, &tname, &targs, &st, &rev, &out, &created, &resolved, &kind, &skillSlug, &reason, &trustSession) == nil {
			if st == "pending" {
				pendingCnt++
			}
			items = append(items, map[string]any{
				"id": id, "session_id": sid, "agent_id": aid, "user_id": uid,
				"requester_name": reqName, "department_name": deptName,
				"connector_id": cid, "connector_name": cname, "tool_name": tname, "tool_args": targs,
				"status": st, "reviewer_id": rev, "tool_output": out,
				"approval_kind": kind, "skill_slug": skillSlug, "reason": reason, "trust_session": trustSession,
				"created_at": created, "resolved_at": resolved,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "pending_count": pendingCnt})
}

// canDecideApproval enforces department scoping and anti-self-approval for HITL decisions.
func (s *Server) canDecideApproval(ctx context.Context, approvalID string) (allowed bool, reason string) {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() {
		return true, ""
	}
	if !p.IsDeptOrSuperAdmin() {
		return false, "仅部门主管或企业超级管理员可审批高危操作"
	}
	if s.store == nil || s.store.Pool == nil {
		return false, "审批存储不可用"
	}
	var reqUserID, toolName, reqDept string
	err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(a.user_id,''), COALESCE(a.tool_name,''), COALESCE(u.department_id,'')
		FROM approval_requests a
		LEFT JOIN users u ON u.id = a.user_id
		WHERE a.id = $1
	`, approvalID).Scan(&reqUserID, &toolName, &reqDept)
	if err != nil {
		// Let ResolveApproval return standard 404 for unknown IDs.
		return true, ""
	}
	if reqUserID != "" && reqUserID == p.UserID {
		return false, "部门主管不可自行审批本人发起的申请，请交由企业超级管理员处理"
	}
	if reqDept == "" || reqDept != p.DepartmentID {
		return false, "仅可审批本部门成员发起的待审批请求"
	}
	if toolName == "quota_topup_request" && reqDept != p.DepartmentID {
		return false, "无权审批其他部门的额度扩容申请"
	}
	return true, ""
}

func (s *Server) handleApprovalDecision(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Approved     bool   `json:"approved"`
		ReviewerID   string `json:"reviewer_id"`
		ReviewNote   string `json:"review_note"`
		TrustSession bool   `json:"trust_session"`
		Guidance     string `json:"guidance"`
		EditedArgs   string `json:"edited_args"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if allowed, reason := s.canDecideApproval(r.Context(), id); !allowed {
		s.audit(r.Context(), r, "rbac_denied", "approval", id, map[string]any{"reason": reason})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": reason})
		return
	}
	p := PrincipalFromContext(r.Context())
	// Always bind reviewer identity to the authenticated JWT principal (prevent client spoofing)
	reviewer := strings.TrimSpace(p.DisplayName)
	if reviewer == "" {
		reviewer = p.UserID
	}
	body.ReviewerID = reviewer
	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "agent engine does not support approvals"})
		return
	}
	guidance := strings.TrimSpace(body.Guidance)
	if guidance == "" {
		guidance = strings.TrimSpace(body.ReviewNote)
	}
	res, err := eino.ResolveApprovalWithOptions(r.Context(), id, drivers.ApprovalDecisionOptions{
		Approved:     body.Approved,
		ReviewerID:   body.ReviewerID,
		TrustSession: body.TrustSession,
		Guidance:     guidance,
		EditedArgs:   body.EditedArgs,
	})
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	action := "reject_approval"
	stLabel := "已拒绝"
	imStatus := "failed"
	if body.Approved {
		action = "approve_tool_execution"
		stLabel = "已批准执行"
		imStatus = "success"
	}
	note := strings.TrimSpace(body.ReviewNote)
	if note != "" {
		res["review_note"] = note
	}
	s.audit(r.Context(), r, action, "approval", id, res)
	mdBody := fmt.Sprintf("**审批结果**：%s\n**审批管理员**：%s（%s）\n**审批单号**：`%s`", stLabel, body.ReviewerID, p.DepartmentName, id)
	if note != "" {
		mdBody += "\n**审批备注**：" + note
	}
	go gov.BroadcastIMNotification(context.Background(), s.store, s.vault, gov.IMOutboundMessage{
		Title:        fmt.Sprintf("HITL 高危审批%s · %s", stLabel, id),
		Status:       imStatus,
		Source:       "approval",
		MarkdownBody: mdBody,
		MetaLines:    []string{"CorpDock Web 审批收件箱"},
	})
	writeJSON(w, http.StatusOK, res)
}

// ApprovalPolicyConfig defines enterprise-wide HITL approval thresholds & SLA rules persisted in system_settings.
type ApprovalPolicyConfig struct {
	AutoApproveReadOnly        bool `json:"auto_approve_read_only"`
	RequireApprovalMCPWrite    bool `json:"require_approval_mcp_write"`
	RequireApprovalSandboxExec bool `json:"require_approval_sandbox_exec"`
	RequireApprovalWikiWrite   bool `json:"require_approval_wiki_write"`
	SLAWarningMinutes          int  `json:"sla_warning_minutes"`
	NotifyIMOnDecision         bool `json:"notify_im_on_decision"`
}

func defaultApprovalPolicy() ApprovalPolicyConfig {
	return ApprovalPolicyConfig{
		AutoApproveReadOnly:        true,
		RequireApprovalMCPWrite:    true,
		RequireApprovalSandboxExec: false,
		RequireApprovalWikiWrite:   false,
		SLAWarningMinutes:          30,
		NotifyIMOnDecision:         true,
	}
}

func normalizeApprovalPolicy(cfg ApprovalPolicyConfig) ApprovalPolicyConfig {
	if cfg.SLAWarningMinutes < 5 {
		cfg.SLAWarningMinutes = 5
	}
	if cfg.SLAWarningMinutes > 1440 {
		cfg.SLAWarningMinutes = 1440
	}
	return cfg
}

func (s *Server) loadApprovalPolicy(ctx context.Context) ApprovalPolicyConfig {
	cfg := defaultApprovalPolicy()
	if s.store == nil || s.store.Pool == nil {
		return cfg
	}
	var raw []byte
	if err := s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='approval_policy'`).Scan(&raw); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &cfg)
	}
	return normalizeApprovalPolicy(cfg)
}

func (s *Server) handleGetApprovalPolicy(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.loadApprovalPolicy(r.Context()))
}

func (s *Server) handleUpdateApprovalPolicy(w http.ResponseWriter, r *http.Request) {
	var body ApprovalPolicyConfig
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的策略配置 JSON"})
		return
	}
	cfg := normalizeApprovalPolicy(body)
	raw, _ := json.Marshal(cfg)
	if s.store != nil && s.store.Pool != nil {
		if _, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at)
			VALUES ('approval_policy', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
		`, string(raw)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "保存审批策略失败：" + err.Error()})
			return
		}
	}
	s.audit(r.Context(), r, "update_approval_policy", "system_settings", "approval_policy", map[string]any{
		"sla_warning_minutes":           cfg.SLAWarningMinutes,
		"require_approval_mcp_write":    cfg.RequireApprovalMCPWrite,
		"require_approval_sandbox_exec": cfg.RequireApprovalSandboxExec,
		"require_approval_wiki_write":   cfg.RequireApprovalWikiWrite,
	})
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleBatchApprovalDecision(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs        []string `json:"ids"`
		Approved   bool     `json:"approved"`
		ReviewNote string   `json:"review_note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的批量审批参数"})
		return
	}
	seen := make(map[string]bool)
	ids := make([]string, 0, len(body.IDs))
	for _, raw := range body.IDs {
		id := strings.TrimSpace(raw)
		if id != "" && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少选择 1 条待审批操作"})
		return
	}
	if len(ids) > 50 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次批量审批最多支持 50 条记录"})
		return
	}
	p := PrincipalFromContext(r.Context())
	reviewer := strings.TrimSpace(p.DisplayName)
	if reviewer == "" {
		reviewer = p.UserID
	}
	if s.registry == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "agent engine unavailable"})
		return
	}
	eino, ok := s.registry.Agent.(*drivers.EinoAgentEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "agent engine does not support approvals"})
		return
	}

	succeeded := make([]string, 0, len(ids))
	failed := make([]map[string]string, 0)
	for _, id := range ids {
		if allowed, reason := s.canDecideApproval(r.Context(), id); !allowed {
			s.audit(r.Context(), r, "rbac_denied", "approval", id, map[string]any{"reason": reason, "batch": true})
			failed = append(failed, map[string]string{"id": id, "error": reason})
			continue
		}
		if _, err := eino.ResolveApproval(r.Context(), id, body.Approved, reviewer); err != nil {
			failed = append(failed, map[string]string{"id": id, "error": err.Error()})
		} else {
			succeeded = append(succeeded, id)
		}
	}
	action := "batch_reject_approvals"
	stLabel := "批量拒绝"
	imStatus := "failed"
	if body.Approved {
		action = "batch_approve_approvals"
		stLabel = "批量批准"
		imStatus = "success"
	}
	note := strings.TrimSpace(body.ReviewNote)
	s.audit(r.Context(), r, action, "approval", strings.Join(succeeded, ","), map[string]any{
		"requested": len(ids), "succeeded": len(succeeded), "failed": len(failed), "review_note": note,
	})
	if len(succeeded) > 0 && s.loadApprovalPolicy(r.Context()).NotifyIMOnDecision {
		mdBody := fmt.Sprintf("**批量审批**：%s（成功 %d / 共 %d 条）\n**审批管理员**：%s（%s）", stLabel, len(succeeded), len(ids), reviewer, p.DepartmentName)
		if note != "" {
			mdBody += "\n**审批备注**：" + note
		}
		go gov.BroadcastIMNotification(context.Background(), s.store, s.vault, gov.IMOutboundMessage{
			Title:        fmt.Sprintf("HITL %s %d 条操作", stLabel, len(succeeded)),
			Status:       imStatus,
			Source:       "approval",
			MarkdownBody: mdBody,
			MetaLines:    []string{"CorpDock Web 批量审批"},
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"approved":  body.Approved,
		"succeeded": succeeded,
		"failed":    failed,
	})
}

// ==================== 4. OBSERVABILITY (OTLP / LANGFUSE) ====================

func (s *Server) handleGetObservability(w http.ResponseWriter, r *http.Request) {
	cfg := s.exporter.LoadSettings(r.Context())
	writeJSON(w, http.StatusOK, cfg)
}

func validateObservabilityEndpoints(cfg observability.Settings) error {
	if ep := strings.TrimSpace(cfg.OTLPEndpoint); ep != "" {
		if err := security.ValidateServiceEndpointURL(ep); err != nil {
			return fmt.Errorf("OTLP 端点不安全：%w", err)
		}
	}
	if host := strings.TrimSpace(cfg.LangfuseHost); host != "" {
		if err := security.ValidateServiceEndpointURL(host); err != nil {
			return fmt.Errorf("Langfuse 地址不安全：%w", err)
		}
	}
	return nil
}

func (s *Server) handleUpdateObservability(w http.ResponseWriter, r *http.Request) {
	var body observability.Settings
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if err := validateObservabilityEndpoints(body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	b, _ := json.Marshal(body)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('observability', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_observability", "system_settings", "observability", map[string]any{
		"otlp_enabled": body.OTLPEnabled, "langfuse_enabled": body.LangfuseEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved", "settings": body})
}

func (s *Server) handleTestObservability(w http.ResponseWriter, r *http.Request) {
	var body observability.Settings
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		body = s.exporter.LoadSettings(r.Context())
	}
	if err := validateObservabilityEndpoints(body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	res := s.exporter.TestConnection(r.Context(), body)
	writeJSON(w, http.StatusOK, res)
}

// ==================== 5. REAL KB BINARY FILE UPLOAD & PGVECTOR REINDEX ====================

// cleanupFailedKBDoc removes a freshly inserted kb_documents row (plus partial chunks and object-store blob)
// using a detached timeout context so client cancellation or indexing errors never leave zombie 'indexing' docs.
func (s *Server) cleanupFailedKBDoc(ctx context.Context, docID, objKey string) {
	if docID == "" {
		return
	}
	cleanCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if s.store != nil && s.store.Pool != nil {
		_, _ = s.store.Pool.Exec(cleanCtx, `DELETE FROM kb_chunks WHERE doc_id=$1`, docID)
		_, _ = s.store.Pool.Exec(cleanCtx, `DELETE FROM kb_documents WHERE id=$1`, docID)
	}
	if objKey != "" && s.registry != nil && s.registry.Storage != nil {
		_ = s.registry.Storage.Delete(cleanCtx, objKey)
	}
}

// markKBDocFailed marks an existing kb_documents row as 'failed' after an in-place reparse failure.
func (s *Server) markKBDocFailed(ctx context.Context, docID string) {
	if docID == "" || s.store == nil || s.store.Pool == nil {
		return
	}
	cleanCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_, _ = s.store.Pool.Exec(cleanCtx, `UPDATE kb_documents SET status='failed' WHERE id=$1`, docID)
}

func (s *Server) handleUploadKBFile(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库上传文档"})
		return
	}
	const maxKBUploadBytes = 64 << 20
	if err := r.ParseMultipartForm(maxKBUploadBytes); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart form"})
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file field is required"})
		return
	}
	defer file.Close()
	if header.Size > maxKBUploadBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "单文件体积超过 64MB 上限，请拆分后上传"})
		return
	}

	cleanName := filepath.Base(header.Filename)
	sourcePath, err := normalizeKBSourcePath(r.FormValue("source_path"), cleanName)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	rawBytes, err := io.ReadAll(io.LimitReader(file, maxKBUploadBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取上传文件失败: " + err.Error()})
		return
	}
	if len(rawBytes) > maxKBUploadBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "单文件体积超过 64MB 上限，请拆分后上传"})
		return
	}
	if len(rawBytes) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "上传的文件内容为空（0 字节），无法解析入库"})
		return
	}
	if err := security.ValidateUploadedFile(cleanName, rawBytes); err != nil {
		s.audit(r.Context(), r, "kb_upload_blocked", "knowledge_base", kbID, map[string]any{"filename": cleanName, "reason": err.Error()})
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	pgk, isPG := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	var md string
	parserUsed := s.registry.Parser.Name()
	var parseTrace drivers.ParseTrace
	var parsedImages []core.ParsedImageAsset

	if dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser); ok {
		kbCfg := drivers.DefaultKBFullConfig()
		if isPG {
			kbCfg = pgk.LoadKBConfig(r.Context(), kbID)
		}
		rich, pErr := dr.ParseRich(r.Context(), cleanName, bytes.NewReader(rawBytes), drivers.DocParseOptions{
			Rules:       kbCfg.ParserEngineRules,
			EnableVLM:   kbCfg.ImageProcessing.Enabled,
			VLMPipeline: kbCfg.ImageProcessing.Pipeline,
			VLMModelID:  kbCfg.ImageProcessing.VLMModelID,
			VLMPrompt:   kbCfg.ImageProcessing.CustomPrompt,
			MaxImages:   kbCfg.ImageProcessing.MaxImagesPerDoc,
			EnableASR:   kbCfg.AudioProcessing.Enabled,
			ASRModelID:  kbCfg.AudioProcessing.ASRModelID,
			ASRLanguage: kbCfg.AudioProcessing.Language,
			ASRPrompt:   kbCfg.AudioProcessing.Prompt,
		})
		if pErr != nil {
			status := http.StatusUnprocessableEntity
			lowErr := strings.ToLower(pErr.Error())
			if strings.Contains(lowErr, "connection refused") || strings.Contains(lowErr, "unavailable") || strings.Contains(lowErr, "deadline exceeded") {
				status = http.StatusBadGateway
			}
			writeJSON(w, status, map[string]string{"error": "文档解析失败（文件可能损坏、加密或格式不兼容）: " + pErr.Error()})
			return
		}
		md = rich.Markdown
		parserUsed = rich.EngineUsed
		parseTrace = rich.Trace
		parsedImages = rich.Images
	} else {
		md, err = s.registry.Parser.ParseToMarkdown(r.Context(), cleanName, bytes.NewReader(rawBytes))
		if err != nil {
			status := http.StatusUnprocessableEntity
			lowErr := strings.ToLower(err.Error())
			if strings.Contains(lowErr, "connection refused") || strings.Contains(lowErr, "unavailable") || strings.Contains(lowErr, "deadline exceeded") {
				status = http.StatusBadGateway
			}
			writeJSON(w, status, map[string]string{"error": "文档解析失败（文件可能损坏、加密或格式不兼容）: " + err.Error()})
			return
		}
		parseTrace = drivers.ParseTrace{RequestedEngine: parserUsed, ActualEngine: parserUsed}
	}
	if strings.TrimSpace(md) == "" && len(parsedImages) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "未能从该文件中提取到有效文本或图像内容，已取消入库"})
		return
	}

	traceBytes, _ := json.Marshal(parseTrace)
	if len(traceBytes) == 0 {
		traceBytes = []byte("{}")
	}

	docID := "doc-" + uuid.NewString()[:8]
	objKey := ""
	objSize := int64(len(rawBytes))
	objProv := ""
	if s.registry.Storage != nil {
		key := fmt.Sprintf("kb-docs/%s/%s/%s", kbID, docID, cleanName)
		if meta, err := s.registry.Storage.Put(r.Context(), key, bytes.NewReader(rawBytes), objSize, header.Header.Get("Content-Type")); err == nil {
			objKey = meta.Key
			objProv = meta.Provider
		}
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, parser_trace, status, object_key, object_size, storage_provider, source_path)
		VALUES ($1,$2,$3,$4,$5,$6::jsonb,'indexing',$7,$8,$9,$10)
	`, docID, kbID, cleanName, md, parserUsed, string(traceBytes), objKey, objSize, objProv, sourcePath)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	chunkCount := 0
	if isPG {
		if cnt, iErr := pgk.IndexDocumentV2(r.Context(), kbID, docID, cleanName, md, parsedImages); iErr != nil {
			s.cleanupFailedKBDoc(r.Context(), docID, objKey)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": iErr.Error()})
			return
		} else {
			chunkCount = cnt
		}
	} else {
		var depts []string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT allowed_dept_ids FROM knowledge_bases WHERE id=$1`, kbID).Scan(&depts)
		if err := s.registry.Knowledge.IndexMarkdown(r.Context(), kbID, docID, md, depts); err != nil {
			s.cleanupFailedKBDoc(r.Context(), docID, objKey)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}
	charCount := len([]rune(md))
	s.audit(r.Context(), r, "upload_kb_file", "kb_document", docID, map[string]any{
		"kb_id": kbID, "filename": cleanName, "source_path": sourcePath, "chars": charCount, "chunks": chunkCount,
		"images": len(parsedImages), "parser": parserUsed, "parser_trace": parseTrace,
		"object_key": objKey, "storage_provider": objProv,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": docID, "kb_id": kbID, "filename": cleanName, "source_path": sourcePath, "parser": parserUsed, "parser_used": parserUsed,
		"parser_trace": parseTrace,
		"chars":        charCount, "chunks": chunkCount, "chunk_count": chunkCount,
		"images": len(parsedImages), "images_count": len(parsedImages),
		"status": "indexed", "object_key": objKey, "storage_provider": objProv,
	})
}

func (s *Server) handleReindexKBs(w http.ResponseWriter, r *http.Request) {
	principal := PrincipalFromContext(r.Context())
	kbID := strings.TrimSpace(r.URL.Query().Get("kb_id"))
	asyncMode := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("async")), "true") || r.URL.Query().Get("async") == "1"
	if r.Body != nil {
		var body struct {
			KBID  string `json:"kb_id"`
			Async bool   `json:"async"`
		}
		if json.NewDecoder(r.Body).Decode(&body) == nil {
			if kbID == "" {
				kbID = strings.TrimSpace(body.KBID)
			}
			if body.Async {
				asyncMode = true
			}
		}
	}
	if kbID == "" {
		if !principal.IsSuperAdmin() {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可执行全库向量重建"})
			return
		}
	} else if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权重建该知识库索引"})
		return
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "current knowledge engine is not pgvector"})
		return
	}
	if asyncMode {
		resID := kbID
		if resID == "" {
			resID = "all"
		}
		p := PrincipalFromContext(r.Context())
		job, attached, err := s.startOrAttachAsyncJob(r.Context(), "kb_reindex", resID, p.DisplayName, "reindexing", "正在后台重算知识库 1024 维语义向量（刷新页面不中断）...")
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		if !attached {
			go func(jobID, targetKB string) {
				defer s.recoverAsyncJob(jobID, "kb_reindex")
				bgCtx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
				defer cancel()
				s.updateAsyncJobProgress(jobID, 25, "embedding", "正在批量调用 Embedding 模型重算所有知识切片向量...")
				count, runErr := pgk.ReindexKB(bgCtx, targetKB)
				if runErr != nil {
					s.finishAsyncJob(jobID, nil, runErr)
					return
				}
				msg := fmt.Sprintf("已完成 %d 个知识切片的 1024 维 pgvector 向量化入库", count)
				s.finishAsyncJob(jobID, map[string]any{"ok": true, "chunks_embedded": count, "message": msg}, nil)
			}(job.ID, kbID)
		}
		writeJSON(w, http.StatusAccepted, map[string]any{
			"ok":       true,
			"async":    true,
			"attached": attached,
			"job":      job,
		})
		return
	}
	count, err := pgk.ReindexKB(r.Context(), kbID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "reindex_kb_vectors", "knowledge_base", kbID, map[string]any{"chunks_embedded": count})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "chunks_embedded": count, "message": fmt.Sprintf("已完成 %d 个知识切片的 1024 维 pgvector 向量化入库", count),
	})
}

func (s *Server) handleGetReindexStatus(w http.ResponseWriter, r *http.Request) {
	principal := PrincipalFromContext(r.Context())
	resID := strings.TrimSpace(r.URL.Query().Get("kb_id"))
	if resID == "" {
		if !principal.IsSuperAdmin() {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可查看全库重建状态"})
			return
		}
		resID = "all"
	} else if !s.canAccessKB(r.Context(), resID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库重建状态"})
		return
	}
	job, ok := s.getLatestAsyncJob(r.Context(), "kb_reindex", resID)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"running": false, "job": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"running": job.Status == "running" || job.Status == "queued",
		"job":     job,
	})
}

// ==================== 6. SANDBOX IDLE SWEEP ====================

func (s *Server) handleSweepRuntimes(w http.ResponseWriter, r *http.Request) {
	ds, ok := s.registry.Sandbox.(*drivers.DockerSandbox)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "docker sandbox not active"})
		return
	}
	maxIdle := 15 * time.Minute
	if r.URL.Query().Get("force_all") == "1" {
		maxIdle = 0
	}
	reaped, err := ds.SweepIdle(r.Context(), maxIdle, func(containerID, sessionID string) {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE runtimes SET status='reaped', last_active_at=NOW() WHERE container_id=$1 OR session_id=$2`, containerID, sessionID)
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "sweep_idle_sandboxes", "runtime", "all", map[string]any{"reaped": reaped})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "reaped": reaped, "message": fmt.Sprintf("已清理回收 %d 个闲置/孤儿沙箱容器（工作区文件保留）", reaped)})
}
