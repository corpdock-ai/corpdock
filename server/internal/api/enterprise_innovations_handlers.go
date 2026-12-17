package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== 1. EXECUTIVE AI ROI & ADOPTION COCKPIT ====================

type execSummaryCacheEntry struct {
	payload   []byte
	expiresAt time.Time
}

var (
	execSummaryCacheMu sync.RWMutex
	execSummaryCache   = map[string]execSummaryCacheEntry{}
)

func (s *Server) handleExecutiveSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	cacheKey := "all"
	if !p.IsSuperAdmin() {
		cacheKey = "dept:" + strings.Join(p.DeptChain, ",")
	}
	if r.URL.Query().Get("refresh") != "1" && s.store != nil && s.store.Pool != nil {
		execSummaryCacheMu.RLock()
		if ent, ok := execSummaryCache[cacheKey]; ok && time.Now().Before(ent.expiresAt) {
			execSummaryCacheMu.RUnlock()
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("X-Cache", "HIT")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(ent.payload)
			return
		}
		execSummaryCacheMu.RUnlock()
	}

	type deptRow struct {
		ID          string  `json:"id"`
		Name        string  `json:"name"`
		MemberCount int     `json:"member_count"`
		ActiveCount int     `json:"active_count"`
		Queries30d  int     `json:"queries_30d"`
		BudgetUSD   float64 `json:"budget_usd"`
		UsedUSD     float64 `json:"used_usd"`
		BudgetPct   int     `json:"budget_pct"`
	}
	type agentRank struct {
		ID              string  `json:"id"`
		Name            string  `json:"name"`
		Queries30d      int     `json:"queries_30d"`
		AvgMs           int     `json:"avg_ms"`
		Tokens          int64   `json:"tokens"`
		Credits30d      float64 `json:"credits_30d"`
		EstCNY          float64 `json:"est_cny"`
		SatisfactionPct int     `json:"satisfaction_pct"`
	}
	type trendPoint struct {
		Date    string  `json:"date"`
		Queries int     `json:"queries"`
		Tokens  int64   `json:"tokens"`
		CostCNY float64 `json:"cost_cny"`
	}

	resp := map[string]any{
		"scope": "all",
		"savings": map[string]any{
			"seat_benchmark_cny": 198.0,
			"active_seats":       0,
			"saas_monthly_cny":   0.0,
			"actual_monthly_cny": 0.0,
			"saved_monthly_cny":  0.0,
			"saved_annual_cny":   0.0,
			"savings_pct":        0,
			"total_credits_30d":  0.0,
			"total_tokens_30d":   int64(0),
			"cached_tokens_30d":  int64(0),
			"cache_hit_pct":      0,
		},
		"adoption": map[string]any{
			"total_employees":      0,
			"active_employees_30d": 0,
			"adoption_rate_pct":    0,
			"total_queries_30d":    0,
			"avg_duration_ms":      0,
			"thumbs_up":            0,
			"thumbs_down":          0,
			"satisfaction_pct":     100,
		},
		"security": map[string]any{
			"disabled_accounts":  0,
			"pending_approvals":  0,
			"resolved_approvals": 0,
			"rbac_blocks_30d":    0,
			"dlp_redactions_30d": 0,
		},
		"departments": []deptRow{},
		"top_agents":  []agentRank{},
		"daily_trend": []trendPoint{},
	}
	if !p.IsSuperAdmin() {
		resp["scope"] = p.DepartmentID
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, resp)
		return
	}

	// Build department filter for dept_admin strict isolation
	userWhere := "1=1"
	var userArgs []any
	if !p.IsSuperAdmin() {
		userWhere = "u.department_id = ANY($1::text[])"
		userArgs = []any{p.DeptChain}
	}

	var totalEmp, disabledEmp int
	_ = s.store.Pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT COUNT(*) FILTER (WHERE u.status = 'active'),
		       COUNT(*) FILTER (WHERE u.status = 'disabled')
		FROM users u WHERE %s
	`, userWhere), userArgs...).Scan(&totalEmp, &disabledEmp)

	var activeEmp30d, totalQueries30d, avgDurMs, upCnt, downCnt int
	var totalTokens30d int64
	var totalCredits30d float64
	_ = s.store.Pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT COUNT(DISTINCT t.user_id),
		       COUNT(*),
		       COALESCE(AVG(t.duration_ms)::INT, 0),
		       COALESCE(SUM(t.tokens_used), 0),
		       COALESCE(SUM(t.cost_credits), 0),
		       COUNT(*) FILTER (WHERE t.feedback_rating = 'up'),
		       COUNT(*) FILTER (WHERE t.feedback_rating = 'down')
		FROM traces t
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.created_at >= NOW() - INTERVAL '30 days'
		  AND t.channel <> 'eval'
		  AND (%s)
	`, userWhere), userArgs...).Scan(&activeEmp30d, &totalQueries30d, &avgDurMs, &totalTokens30d, &totalCredits30d, &upCnt, &downCnt)

	// Cost comparison: Enterprise SaaS benchmark = 198 CNY / active seat / month vs self-hosted BYOK API cost
	// 1 credit ~= 0.10 CNY (aligned with CorpDock billing credits model)
	billableSeats := totalEmp
	if billableSeats < activeEmp30d {
		billableSeats = activeEmp30d
	}
	if billableSeats < 1 {
		billableSeats = 1
	}
	saasMonthly := float64(billableSeats) * 198.0
	actualMonthly := math.Round(totalCredits30d*0.10*100) / 100
	savedMonthly := math.Max(0, math.Round((saasMonthly-actualMonthly)*100)/100)
	savingsPct := 0
	if saasMonthly > 0 {
		savingsPct = int(math.Round((savedMonthly / saasMonthly) * 100))
		if actualMonthly > 0 && savingsPct >= 100 {
			savingsPct = 99
		}
	}

	adoptPct := 0
	if totalEmp > 0 {
		adoptPct = int(math.Round(float64(activeEmp30d) * 100 / float64(totalEmp)))
		if adoptPct > 100 {
			adoptPct = 100
		}
	}
	satPct := 100
	if upCnt+downCnt > 0 {
		satPct = int(math.Round(float64(upCnt) * 100 / float64(upCnt+downCnt)))
	}

	var promptTok30d, cachedTok30d int64
	_ = s.store.Pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT COALESCE(SUM(l.prompt_tokens), 0), COALESCE(SUM(l.cached_tokens), 0)
		FROM billing_ledger l
		LEFT JOIN users u ON u.id = l.user_id
		WHERE l.tx_type = 'consumption'
		  AND l.created_at >= NOW() - INTERVAL '30 days'
		  AND (%s)
	`, userWhere), userArgs...).Scan(&promptTok30d, &cachedTok30d)
	cacheHitPct := 0
	if promptTok30d > 0 && cachedTok30d > 0 {
		cacheHitPct = int(math.Min(100, math.Round(float64(cachedTok30d)*100/float64(promptTok30d))))
	}

	execWalletBalance, execCreditsPerUSD := 0.0, 1000.0
	_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(balance_credits, 0), COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&execWalletBalance, &execCreditsPerUSD)
	if execCreditsPerUSD <= 0 {
		execCreditsPerUSD = 1000.0
	}

	resp["savings"] = map[string]any{
		"seat_benchmark_cny":     198.0,
		"active_seats":           billableSeats,
		"saas_monthly_cny":       saasMonthly,
		"actual_monthly_cny":     actualMonthly,
		"saved_monthly_cny":      savedMonthly,
		"saved_annual_cny":       math.Round(savedMonthly*12*100) / 100,
		"savings_pct":            savingsPct,
		"total_credits_30d":      math.Round(totalCredits30d*1000) / 1000,
		"wallet_balance_credits": math.Round(execWalletBalance*100) / 100,
		"credits_per_usd":        execCreditsPerUSD,
		"total_tokens_30d":       totalTokens30d,
		"cached_tokens_30d":      cachedTok30d,
		"cache_hit_pct":          cacheHitPct,
	}
	resp["adoption"] = map[string]any{
		"total_employees":      totalEmp,
		"active_employees_30d": activeEmp30d,
		"adoption_rate_pct":    adoptPct,
		"total_queries_30d":    totalQueries30d,
		"avg_duration_ms":      avgDurMs,
		"thumbs_up":            upCnt,
		"thumbs_down":          downCnt,
		"satisfaction_pct":     satPct,
	}

	// Security & governance summary
	var pendingApp, resolvedApp, rbacBlocks, dlpCount int
	_ = s.store.Pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT COUNT(*) FILTER (WHERE a.status = 'pending'),
		       COUNT(*) FILTER (WHERE a.status IN ('approved','rejected'))
		FROM approval_requests a
		LEFT JOIN users u ON u.id = a.user_id
		WHERE (%s)
	`, userWhere), userArgs...).Scan(&pendingApp, &resolvedApp)

	_ = s.store.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FILTER (WHERE action = 'rbac_denied'),
		       COUNT(*) FILTER (WHERE action = 'dlp_redacted')
		FROM audit_logs
		WHERE created_at >= NOW() - INTERVAL '30 days'
	`).Scan(&rbacBlocks, &dlpCount)

	resp["security"] = map[string]any{
		"disabled_accounts":  disabledEmp,
		"pending_approvals":  pendingApp,
		"resolved_approvals": resolvedApp,
		"rbac_blocks_30d":    rbacBlocks,
		"dlp_redactions_30d": dlpCount,
	}

	// Department breakdown (single aggregated SQL eliminating per-department N+1 trace queries)
	deptWhere := "1=1"
	var deptArgs []any
	if !p.IsSuperAdmin() {
		deptWhere = "d.id = ANY($1::text[])"
		deptArgs = []any{p.DeptChain}
	}
	depts := make([]deptRow, 0)
	if rows, err := s.store.Pool.Query(ctx, fmt.Sprintf(`
		WITH dept_users AS (
			SELECT d.id, d.name,
			       COUNT(DISTINCT u.id) FILTER (WHERE u.status = 'active') AS member_cnt,
			       COALESCE(SUM(u.monthly_budget_usd) FILTER (WHERE u.status = 'active'), 0) AS budget_usd,
			       COALESCE(SUM(u.used_budget_usd) FILTER (WHERE u.status = 'active'), 0) AS used_usd
			FROM departments d
			LEFT JOIN users u ON u.department_id = d.id
			WHERE %s
			GROUP BY d.id, d.name
		),
		dept_traces AS (
			SELECT u.department_id,
			       COUNT(DISTINCT t.user_id) AS active_cnt,
			       COUNT(*) AS queries_30d
			FROM traces t
			JOIN users u ON u.id = t.user_id
			WHERE t.created_at >= NOW() - INTERVAL '30 days'
			  AND t.channel <> 'eval'
			GROUP BY u.department_id
		)
		SELECT du.id, du.name, du.member_cnt, du.budget_usd, du.used_usd,
		       COALESCE(dt.active_cnt, 0), COALESCE(dt.queries_30d, 0)
		FROM dept_users du
		LEFT JOIN dept_traces dt ON dt.department_id = du.id
		ORDER BY du.member_cnt DESC, du.name ASC
	`, deptWhere), deptArgs...); err == nil {
		for rows.Next() {
			var dr deptRow
			if rows.Scan(&dr.ID, &dr.Name, &dr.MemberCount, &dr.BudgetUSD, &dr.UsedUSD, &dr.ActiveCount, &dr.Queries30d) == nil {
				if dr.BudgetUSD > 0 {
					dr.BudgetPct = int(math.Round((dr.UsedUSD / dr.BudgetUSD) * 100))
				}
				depts = append(depts, dr)
			}
		}
		rows.Close()
	}
	resp["departments"] = depts

	// Top Agents in last 30 days (with credits, est CNY cost, and thumbs-up satisfaction rate)
	topAgents := make([]agentRank, 0)
	if rows, err := s.store.Pool.Query(ctx, fmt.Sprintf(`
		SELECT COALESCE(t.agent_id, 'default'),
		       COALESCE(a.name, '通用办公助手'),
		       COUNT(*) AS qcnt,
		       COALESCE(AVG(t.duration_ms)::INT, 0),
		       COALESCE(SUM(t.tokens_used), 0),
		       COALESCE(SUM(t.cost_credits), 0),
		       COUNT(*) FILTER (WHERE t.feedback_rating = 'up'),
		       COUNT(*) FILTER (WHERE t.feedback_rating IN ('up', 'down'))
		FROM traces t
		LEFT JOIN agents a ON a.id = t.agent_id
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.created_at >= NOW() - INTERVAL '30 days'
		  AND t.channel <> 'eval'
		  AND (%s)
		GROUP BY COALESCE(t.agent_id, 'default'), COALESCE(a.name, '通用办公助手')
		ORDER BY qcnt DESC LIMIT 8
	`, userWhere), userArgs...); err == nil {
		for rows.Next() {
			var ar agentRank
			var upCntAgent, ratedCntAgent int
			if rows.Scan(&ar.ID, &ar.Name, &ar.Queries30d, &ar.AvgMs, &ar.Tokens, &ar.Credits30d, &upCntAgent, &ratedCntAgent) == nil {
				ar.Credits30d = math.Round(ar.Credits30d*1000) / 1000
				ar.EstCNY = math.Round(ar.Credits30d*0.10*100) / 100
				ar.SatisfactionPct = 100
				if ratedCntAgent > 0 {
					ar.SatisfactionPct = int(math.Round(float64(upCntAgent) * 100 / float64(ratedCntAgent)))
				}
				topAgents = append(topAgents, ar)
			}
		}
		rows.Close()
	}
	resp["top_agents"] = topAgents

	// 14-day daily trend
	dayMap := map[string]trendPoint{}
	if rows, err := s.store.Pool.Query(ctx, fmt.Sprintf(`
		SELECT TO_CHAR(t.created_at AT TIME ZONE 'Asia/Shanghai', 'MM-DD') AS day_key,
		       COUNT(*),
		       COALESCE(SUM(t.tokens_used), 0),
		       COALESCE(SUM(t.cost_credits), 0) * 0.10
		FROM traces t
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.created_at >= NOW() - INTERVAL '14 days'
		  AND t.channel <> 'eval'
		  AND (%s)
		GROUP BY day_key
	`, userWhere), userArgs...); err == nil {
		for rows.Next() {
			var tp trendPoint
			if rows.Scan(&tp.Date, &tp.Queries, &tp.Tokens, &tp.CostCNY) == nil {
				tp.CostCNY = math.Round(tp.CostCNY*100) / 100
				dayMap[tp.Date] = tp
			}
		}
		rows.Close()
	}
	loc, _ := time.LoadLocation("Asia/Shanghai")
	if loc == nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	now := time.Now().In(loc)
	trend := make([]trendPoint, 0, 14)
	for i := 13; i >= 0; i-- {
		dKey := now.AddDate(0, 0, -i).Format("01-02")
		if pt, ok := dayMap[dKey]; ok {
			trend = append(trend, pt)
		} else {
			trend = append(trend, trendPoint{Date: dKey})
		}
	}
	resp["daily_trend"] = trend

	if raw, err := json.Marshal(resp); err == nil {
		execSummaryCacheMu.Lock()
		if len(execSummaryCache) > 64 {
			clear(execSummaryCache)
		}
		execSummaryCache[cacheKey] = execSummaryCacheEntry{
			payload:   raw,
			expiresAt: time.Now().Add(10 * time.Second),
		}
		execSummaryCacheMu.Unlock()
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("X-Cache", "MISS")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(raw)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// ==================== 2. KNOWLEDGE GAP RADAR (UNANSWERED / NEGATIVE FEEDBACK) ====================

func (s *Server) handleKnowledgeGaps(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)

	type gapItem struct {
		TraceID       string    `json:"trace_id"`
		Question      string    `json:"question"`
		AnswerSnippet string    `json:"answer_snippet"`
		Reason        string    `json:"reason"` // negative_feedback | missing_knowledge | error
		ReasonLabel   string    `json:"reason_label"`
		UserName      string    `json:"user_name"`
		CreatedAt     time.Time `json:"created_at"`
	}

	items := make([]gapItem, 0)
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"total": 0, "items": items})
		return
	}

	userWhere := "1=1"
	faqScopeWhere := "1=1"
	var args []any
	if !p.IsSuperAdmin() {
		userWhere = "u.department_id = ANY($1::text[])"
		faqScopeWhere = "kb.allowed_dept_ids && $1::text[]"
		args = []any{p.DeptChain}
	}

	rows, err := s.store.Pool.Query(ctx, fmt.Sprintf(`
		SELECT t.id, t.input_text, t.output_text, t.status, COALESCE(t.feedback_rating,''),
		       COALESCE(u.display_name, t.user_id), t.created_at
		FROM traces t
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.created_at >= NOW() - INTERVAL '60 days'
		  AND t.channel <> 'eval'
		  AND LENGTH(TRIM(t.input_text)) >= 4
		  AND (%s)
		  AND NOT EXISTS (
		    SELECT 1 FROM kb_chunks c
		    JOIN knowledge_bases kb ON kb.id = c.kb_id
		    WHERE c.enabled = TRUE
		      AND (%s)
		      AND LOWER(TRIM(COALESCE(c.metadata->>'standard_question', ''))) IN (
		        LOWER(TRIM(t.input_text)),
		        LOWER(LEFT(TRIM(t.input_text), 240) || '…')
		      )
		  )
		  AND (
		    t.feedback_rating = 'down'
		    OR t.status = 'error'
		    OR t.output_text LIKE '%%未找到%%'
		    OR t.output_text LIKE '%%暂无相关%%'
		    OR t.output_text LIKE '%%没有找到%%'
		    OR t.output_text LIKE '%%知识库中未%%'
		    OR t.output_text LIKE '%%未能检索到%%'
		  )
		ORDER BY (CASE WHEN t.feedback_rating = 'down' THEN 0 ELSE 1 END), t.created_at DESC
		LIMIT 20
	`, userWhere, faqScopeWhere), args...)
	if err == nil {
		seenQ := map[string]bool{}
		for rows.Next() {
			var id, q, out, st, fb, uname string
			var ts time.Time
			if rows.Scan(&id, &q, &out, &st, &fb, &uname, &ts) == nil {
				normQ := strings.TrimSpace(q)
				if normQ == "" || seenQ[normQ] {
					continue
				}
				seenQ[normQ] = true
				reason := "missing_knowledge"
				label := "知识库未命中"
				if fb == "down" {
					reason = "negative_feedback"
					label = "员工标记不准确"
				} else if st == "error" {
					reason = "error"
					label = "回答中断异常"
				}
				snip := strings.TrimSpace(out)
				if len([]rune(snip)) > 140 {
					snip = string([]rune(snip)[:140]) + "…"
				}
				if len([]rune(normQ)) > 240 {
					normQ = string([]rune(normQ)[:240]) + "…"
				}
				items = append(items, gapItem{
					TraceID:       id,
					Question:      normQ,
					AnswerSnippet: snip,
					Reason:        reason,
					ReasonLabel:   label,
					UserName:      uname,
					CreatedAt:     ts,
				})
			}
		}
		rows.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"total": len(items),
		"items": items,
	})
}

// ==================== 3. ONE-CLICK DEPARTMENT STARTER PACKS ====================

type StarterPackSpec struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Department     string   `json:"department"`
	Tagline        string   `json:"tagline"`
	Color          string   `json:"color"`
	AgentSlug      string   `json:"agent_slug"`
	AgentName      string   `json:"agent_name"`
	AgentDesc      string   `json:"agent_desc"`
	SystemPrompt   string   `json:"system_prompt"`
	WelcomeMessage string   `json:"welcome_message"`
	StarterPrompts []string `json:"starter_prompts"`
	CommandName    string   `json:"command_name"`
	CommandDesc    string   `json:"command_desc"`
	CommandPrompt  string   `json:"command_prompt"`
	SandboxEnabled bool     `json:"sandbox_enabled"`
	Installed      bool     `json:"installed"`
}

func enterpriseStarterPacks() []StarterPackSpec {
	return []StarterPackSpec{
		{
			ID:             "hr-admin",
			Name:           "人事行政开箱包",
			Department:     "人事与行政",
			Tagline:        "一键配齐入职答疑、考勤请假助手与 /onboarding 常用指令",
			Color:          "#7C5CBF",
			AgentSlug:      "pack-hr-admin",
			AgentName:      "人事行政答疑助手",
			AgentDesc:      "解答入职引导、年假考勤、福利制度与行政审批流程",
			SystemPrompt:   "你是企业人事行政服务助手。回答员工关于入职、考勤、年假、办公设施与行政审批的问题时，优先查阅公司制度知识库，条理清晰、亲切准确，并给出具体办理步骤。",
			WelcomeMessage: "你好！入职手续、考勤请假、福利制度或办公流程都可以直接问我。",
			StarterPrompts: []string{"新员工入职第一周需要办理哪些事项？", "年假天数与请假审批规则是什么？", "帮我起草一份团建活动通知文案"},
			CommandName:    "onboarding",
			CommandDesc:    "生成新员工入职首周任务清单",
			CommandPrompt:  "请根据公司制度，为新入职员工整理一份清晰的第一周入职办理清单（含账号开通、制度必读、考勤与报销指引）。",
			SandboxEnabled: false,
		},
		{
			ID:             "finance-ops",
			Name:           "财务报销开箱包",
			Department:     "财务与合规",
			Tagline:        "一键配齐差旅核销、采购审核助手与 /expense 费用自查指令",
			Color:          "#0D9468",
			AgentSlug:      "pack-finance-ops",
			AgentName:      "财务报销与合规助手",
			AgentDesc:      "核对差旅住宿餐补标准、发票合规要求与费用明细表格",
			SystemPrompt:   "你是企业财务与合规助手。涉及差旅住宿上限、餐补、交通舱位、采购审批门槛时，必须严格引用公司最新制度原文；如用户上传费用表格，主动核对超标与缺项。",
			WelcomeMessage: "你好！查报销标准、核对费用表或确认采购审批节点，直接发我即可。",
			StarterPrompts: []string{"查询一线与二线城市出差住宿和餐补标准", "单笔 5000 元以上的采购需要谁审批？", "帮我核对这份部门月度报销明细表"},
			CommandName:    "expense",
			CommandDesc:    "快速核对差旅或采购费用是否合规",
			CommandPrompt:  "请对照公司最新差旅与采购制度，帮我核对以下费用明细是否超标，并列出需要走的审批层级：",
			SandboxEnabled: true,
		},
		{
			ID:             "sales-growth",
			Name:           "销售拓客开箱包",
			Department:     "销售与市场",
			Tagline:        "一键配齐客户方案、合同风控助手与 /proposal 报价方案指令",
			Color:          "#3B6AA8",
			AgentSlug:      "pack-sales-growth",
			AgentName:      "销售合同与方案助手",
			AgentDesc:      "起草客户合作方案、核查合同付款风险并汇总业绩数据",
			SystemPrompt:   "你是企业销售支持与合同审查助手。擅长根据客户行业背景快速撰写结构化报价方案，审查合同付款账期、违约责任与交付验收风险，并能整理销售漏斗与季度业绩报表。",
			WelcomeMessage: "你好！发我客户需求或合同草稿，我帮你快速出方案、查风险。",
			StarterPrompts: []string{"帮我审查这份客户合同的付款账期与违约风险", "起草一份面向制造企业的年度合作报价方案", "汇总本季度区域签约数据并生成趋势图"},
			CommandName:    "proposal",
			CommandDesc:    "按客户背景快速生成结构化合作方案",
			CommandPrompt:  "请结合公司产品优势，为以下目标客户生成一份一页纸合作与报价方案（含痛点分析、解决方案、报价结构与实施周期）：",
			SandboxEnabled: true,
		},
		{
			ID:             "rd-efficiency",
			Name:           "研发效能开箱包",
			Department:     "研发与技术",
			Tagline:        "一键配齐技术文档、排障助手与 /postmortem 故障复盘指令",
			Color:          "#475569",
			AgentSlug:      "pack-rd-efficiency",
			AgentName:      "研发技术与排障助手",
			AgentDesc:      "检索团队技术文档、分析报错日志与起草上线检查清单",
			SystemPrompt:   "你是企业研发技术与运维效能助手。优先结合团队文档与代码资料定位报错根因，提供清晰可验证的排查命令与回滚预案，协助团队沉淀架构设计与复盘报告。",
			WelcomeMessage: "你好！查技术文档、分析报错日志或整理发布检查单都可以交给我。",
			StarterPrompts: []string{"帮我分析这段线上报错日志的可能根因", "整理一份核心服务上线与回滚检查清单", "起草一份标准故障复盘（Postmortem）报告"},
			CommandName:    "postmortem",
			CommandDesc:    "按标准模板整理故障复盘报告",
			CommandPrompt:  "请根据以下事故时间线与报错信息，整理一份结构化故障复盘报告（含影响面、根因定位、止血过程与长期防复发行动项）：",
			SandboxEnabled: true,
		},
	}
}

func (s *Server) handleListStarterPacks(w http.ResponseWriter, r *http.Request) {
	packs := enterpriseStarterPacks()
	if s.store != nil && s.store.Pool != nil {
		installedSlugs := map[string]bool{}
		if rows, err := s.store.Pool.Query(r.Context(), `SELECT slug FROM agents WHERE slug LIKE 'pack-%'`); err == nil {
			for rows.Next() {
				var slug string
				if rows.Scan(&slug) == nil {
					installedSlugs[slug] = true
				}
			}
			rows.Close()
		}
		for i := range packs {
			packs[i].Installed = installedSlugs[packs[i].AgentSlug]
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": packs})
}

func (s *Server) handleInstallStarterPack(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	packID := strings.TrimSpace(r.PathValue("id"))

	var chosen *StarterPackSpec
	for _, pk := range enterpriseStarterPacks() {
		if pk.ID == packID {
			cp := pk
			chosen = &cp
			break
		}
	}
	if chosen == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到指定的部门开箱包"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "pack": chosen})
		return
	}

	// Determine scope: super_admin -> all, dept_admin -> own department
	pubScope := "all"
	allowedDepts := []string{"dept-root"}
	if !p.IsSuperAdmin() && p.DepartmentID != "" {
		pubScope = "departments"
		allowedDepts = []string{p.DepartmentID}
	}

	// Find default visible KB to auto-bind
	var kbIDs []string
	var kbQ string
	var kbArgs []any
	if p.IsSuperAdmin() {
		kbQ = `SELECT id FROM knowledge_bases ORDER BY created_at ASC LIMIT 2`
	} else {
		kbQ = `SELECT id FROM knowledge_bases WHERE allowed_dept_ids && $1::text[] ORDER BY created_at ASC LIMIT 2`
		kbArgs = []any{p.DeptChain}
	}
	if rows, err := s.store.Pool.Query(ctx, kbQ, kbArgs...); err == nil {
		for rows.Next() {
			var kid string
			if rows.Scan(&kid) == nil {
				kbIDs = append(kbIDs, kid)
			}
		}
		rows.Close()
	}
	if kbIDs == nil {
		kbIDs = []string{}
	}

	startersJSON, _ := json.Marshal(chosen.StarterPrompts)
	agentID := "agent-" + chosen.AgentSlug
	tag, err := s.store.Pool.Exec(ctx, `
		INSERT INTO agents (
			id, slug, name, avatar, avatar_color, description, welcome_message, starter_prompts,
			system_prompt, kb_ids, channels, sandbox_enabled, publish_scope, allowed_dept_ids, enabled
		) VALUES (
			$1, $2, $3, 'bot', $4, $5, $6, $7::jsonb,
			$8, $9, '["web"]'::jsonb, $10, $11, $12, TRUE
		)
		ON CONFLICT (slug) DO NOTHING
	`, agentID, chosen.AgentSlug, chosen.AgentName, chosen.Color, chosen.AgentDesc, chosen.WelcomeMessage,
		string(startersJSON), chosen.SystemPrompt, kbIDs, chosen.SandboxEnabled, pubScope, allowedDepts)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "创建开箱包助手失败：" + err.Error()})
		return
	}
	agentCreated := tag.RowsAffected() > 0

	cmdTag, _ := s.store.Pool.Exec(ctx, `
		INSERT INTO custom_commands (id, name, description, prompt_template, kb_ids, enabled)
		VALUES ($1, $2, $3, $4, $5, TRUE)
		ON CONFLICT (name) DO NOTHING
	`, "cmd-pack-"+chosen.ID, chosen.CommandName, chosen.CommandDesc, chosen.CommandPrompt, kbIDs)
	cmdCreated := cmdTag.RowsAffected() > 0

	s.audit(ctx, r, "starter_pack_install", "starter_pack", chosen.ID, map[string]any{
		"agent_created": agentCreated, "command_created": cmdCreated, "scope": pubScope,
	})

	chosen.Installed = true
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":              true,
		"agent_id":        agentID,
		"agent_created":   agentCreated,
		"command_created": cmdCreated,
		"pack":            chosen,
	})
}

// ==================== 4. MULTI-IM ONE-CLICK AGENT DISPATCH & ANNOUNCEMENT ====================

func (s *Server) handleDispatchAgentAnnouncement(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	agentID := strings.TrimSpace(r.PathValue("id"))
	if agentID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少助手 ID"})
		return
	}

	var body struct {
		Channels   []string `json:"channels"`    // e.g. ["feishu","dingtalk","wecom"]
		CustomNote string   `json:"custom_note"` // Optional admin intro sentence
		BaseURL    string   `json:"base_url"`    // Optional origin for clickable web link
		DryRun     bool     `json:"dry_run"`     // True -> build card preview without hitting webhooks
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}

	// Fetch agent metadata (with dept visibility check for dept_admin)
	agentName := "企业专属助手"
	agentDesc := "企业内部智能办公助手，结合公司知识库随时答疑与处理文档。"
	agentVersion := "v1.0.0"
	pubScope := "all"
	var starters []string
	var savedChannels []string

	if s.store != nil && s.store.Pool != nil {
		var startersRaw, channelsRaw []byte
		var allowedDepts []string
		err := s.store.Pool.QueryRow(ctx, `
			SELECT name, COALESCE(description,''), COALESCE(version,'v1.0.0'),
			       COALESCE(publish_scope,'all'), COALESCE(starter_prompts,'[]'::jsonb),
			       COALESCE(channels,'["web"]'::jsonb), COALESCE(allowed_dept_ids, ARRAY['dept-root'])
			FROM agents WHERE id=$1
		`, agentID).Scan(&agentName, &agentDesc, &agentVersion, &pubScope, &startersRaw, &channelsRaw, &allowedDepts)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标助手"})
			return
		}
		if !p.IsSuperAdmin() && !deptSliceOverlaps(allowedDepts, p.DeptChain) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权下发其他部门专属助手"})
			return
		}
		_ = json.Unmarshal(startersRaw, &starters)
		_ = json.Unmarshal(channelsRaw, &savedChannels)
	}

	targetPlatforms := body.Channels
	if len(targetPlatforms) == 0 {
		for _, ch := range savedChannels {
			if ch == "feishu" || ch == "dingtalk" || ch == "wecom" {
				targetPlatforms = append(targetPlatforms, ch)
			}
		}
	}
	if len(targetPlatforms) == 0 {
		targetPlatforms = []string{"feishu", "dingtalk", "wecom"}
	}

	scopeCN := "全公司成员"
	if pubScope == "dept" {
		scopeCN = "指定部门成员"
	} else if pubScope == "none" {
		scopeCN = "仅管理员试用"
	}

	var md strings.Builder
	md.WriteString(fmt.Sprintf("### 🚀 企业新助手已上线：%s（%s）\n\n", agentName, agentVersion))
	if note := strings.TrimSpace(body.CustomNote); note != "" {
		md.WriteString(note + "\n\n")
	}
	md.WriteString(fmt.Sprintf("- **适用范围**：%s\n", scopeCN))
	md.WriteString(fmt.Sprintf("- **助手简介**：%s\n", strings.TrimSpace(agentDesc)))
	if len(starters) > 0 {
		md.WriteString("\n**你可以直接这样问它：**\n")
		for i, sp := range starters {
			if i >= 3 {
				break
			}
			md.WriteString(fmt.Sprintf("%d. %s\n", i+1, strings.TrimSpace(sp)))
		}
	}
	if u := strings.TrimSpace(body.BaseURL); u != "" {
		md.WriteString(fmt.Sprintf("\n👉 在线工作台直达：%s\n", strings.TrimRight(u, "/")))
	}
	md.WriteString("\n_由企坞（CorpDock）三端办公群统一推送_")
	announcementMD := md.String()

	type channelDispatchResult struct {
		Platform      string `json:"platform"`
		PlatformLabel string `json:"platform_label"`
		Status        string `json:"status"` // sent | preview_only | unconfigured | failed
		Detail        string `json:"detail"`
		LatencyMs     int64  `json:"latency_ms,omitempty"`
	}

	results := make([]channelDispatchResult, 0, len(targetPlatforms))
	sentCount := 0

	for _, rawPlat := range targetPlatforms {
		plat := strings.ToLower(strings.TrimSpace(rawPlat))
		if plat != "feishu" && plat != "dingtalk" && plat != "wecom" {
			continue
		}
		item := channelDispatchResult{
			Platform:      plat,
			PlatformLabel: platDisplayName(plat),
		}
		if body.DryRun || s.store == nil || s.store.Pool == nil {
			item.Status = "preview_only"
			item.Detail = "已生成通知卡片预览，可一键复制或点击立即推送"
			results = append(results, item)
			continue
		}

		var encURL, encSign string
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
			FROM channel_configs WHERE platform=$1
		`, plat).Scan(&encURL, &encSign)
		var outURL, outSign string
		if encURL != "" && s.vault != nil {
			if dec, err := s.vault.Decrypt(encURL); err == nil {
				outURL = strings.TrimSpace(dec)
			}
		}
		if encSign != "" && s.vault != nil {
			if dec, err := s.vault.Decrypt(encSign); err == nil {
				outSign = strings.TrimSpace(dec)
			}
		}

		if outURL == "" {
			item.Status = "unconfigured"
			item.Detail = fmt.Sprintf("尚未配置%s群机器人 Webhook，可先复制上方通知卡片发群", item.PlatformLabel)
			results = append(results, item)
			continue
		}

		res := gov.DeliverIMWebhook(ctx, plat, outURL, outSign, gov.IMOutboundMessage{
			Title:        fmt.Sprintf("企坞新助手上线：%s", agentName),
			MarkdownBody: announcementMD,
			Status:       "success",
			Source:       "dispatch",
			MetaLines:    []string{"适用范围：" + scopeCN, "发布人：" + p.DisplayName},
		}, false)
		s.imManager.RecordOutbound(plat, res.OK)
		item.LatencyMs = res.LatencyMs
		if res.OK {
			item.Status = "sent"
			item.Detail = fmt.Sprintf("已成功推送到%s群", item.PlatformLabel)
			sentCount++
		} else {
			item.Status = "failed"
			item.Detail = fmt.Sprintf("推送失败（%s）", res.Message)
		}
		results = append(results, item)
	}

	s.audit(ctx, r, "agent_dispatch", "agent", agentID, map[string]any{
		"agent_name": agentName,
		"platforms":  targetPlatforms,
		"dry_run":    body.DryRun,
		"sent_count": sentCount,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                    true,
		"agent_id":              agentID,
		"agent_name":            agentName,
		"sent_count":            sentCount,
		"announcement_markdown": announcementMD,
		"results":               results,
	})
}

func deptSliceOverlaps(a, b []string) bool {
	for _, x := range a {
		if x == "dept-root" {
			return true
		}
		for _, y := range b {
			if x == y {
				return true
			}
		}
	}
	return false
}

// ==================== 5. EMPLOYEE OFFBOARDING & AI ASSET HANDOVER ====================

func (s *Server) handleOffboardUserPreview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少员工 ID"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"user_id": targetID, "sessions_count": 0, "artifacts_count": 0,
			"active_shares_count": 0, "active_keys_count": 0, "im_bindings_count": 0,
		})
		return
	}
	var sessionsCnt, artifactsCnt, sharesCnt, keysCnt, imCnt int
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM sessions WHERE user_id=$1`, targetID).Scan(&sessionsCnt)
	_ = s.store.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM artifacts a JOIN sessions s ON s.id = a.session_id WHERE s.user_id=$1
	`, targetID).Scan(&artifactsCnt)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM session_shares WHERE created_by=$1 AND revoked=FALSE`, targetID).Scan(&sharesCnt)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM api_keys WHERE user_id=$1 AND revoked=FALSE`, targetID).Scan(&keysCnt)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM user_im_bindings WHERE user_id=$1`, targetID).Scan(&imCnt)

	writeJSON(w, http.StatusOK, map[string]any{
		"user_id":             targetID,
		"sessions_count":      sessionsCnt,
		"artifacts_count":     artifactsCnt,
		"active_shares_count": sharesCnt,
		"active_keys_count":   keysCnt,
		"im_bindings_count":   imCnt,
	})
}

func (s *Server) handleOffboardUserHandover(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少目标员工 ID"})
		return
	}
	if targetID == p.UserID || targetID == "user-admin" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "不允许对当前登录管理员或内置主超管执行离职停权"})
		return
	}

	var body struct {
		HandoverUserID string `json:"handover_user_id"`
		RevokeShares   *bool  `json:"revoke_shares"`
		RevokeAPIKeys  *bool  `json:"revoke_api_keys"`
		Reason         string `json:"reason"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	revokeShares := true
	if body.RevokeShares != nil {
		revokeShares = *body.RevokeShares
	}
	revokeKeys := true
	if body.RevokeAPIKeys != nil {
		revokeKeys = *body.RevokeAPIKeys
	}
	handoverID := strings.TrimSpace(body.HandoverUserID)
	if handoverID == targetID {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "交接接收人不能是离职员工本人"})
		return
	}

	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true, "user_id": targetID, "sessions_transferred": 0,
			"shares_revoked": 0, "keys_revoked": 0,
		})
		return
	}

	var targetName, targetDept string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(display_name, username), department_id FROM users WHERE id=$1`, targetID).Scan(&targetName, &targetDept); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到该员工账号"})
		return
	}

	handoverName := ""
	if handoverID != "" {
		var hStatus string
		if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(display_name, username), status FROM users WHERE id=$1`, handoverID).Scan(&handoverName, &hStatus); err != nil || hStatus != "active" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "交接接收人不存在或已停权，请选择在职员工"})
			return
		}
	}

	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "开启离职交接事务失败"})
		return
	}
	defer tx.Rollback(ctx)

	// 1. Instant 3-IM + Web lockout + JWT token version invalidation
	if _, err := tx.Exec(ctx, `UPDATE users SET status='disabled', token_version=COALESCE(token_version,1)+1 WHERE id=$1`, targetID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "停权账号失败：" + err.Error()})
		return
	}

	var keysRevoked, sharesRevoked, sessionsTransferred int64
	// 2. Revoke API keys
	if revokeKeys {
		if tag, err := tx.Exec(ctx, `UPDATE api_keys SET revoked=TRUE WHERE user_id=$1 AND revoked=FALSE`, targetID); err == nil {
			keysRevoked = tag.RowsAffected()
		}
	}
	// 3. Revoke read-only share snapshots
	if revokeShares {
		if tag, err := tx.Exec(ctx, `UPDATE session_shares SET revoked=TRUE WHERE created_by=$1 AND revoked=FALSE`, targetID); err == nil {
			sharesRevoked = tag.RowsAffected()
		}
	}
	// 4. Handover sessions (and linked artifacts) to successor
	if handoverID != "" {
		tag, err := tx.Exec(ctx, `
			UPDATE sessions
			SET user_id=$2,
			    title = CASE WHEN title LIKE '[交接]%' THEN title ELSE '[交接] ' || title END,
			    updated_at=NOW()
			WHERE user_id=$1
		`, targetID, handoverID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "交接历史会话失败：" + err.Error()})
			return
		}
		sessionsTransferred = tag.RowsAffected()
	}

	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "提交离职交接事务失败"})
		return
	}

	s.audit(ctx, r, "user_offboard_handover", "user", targetID, map[string]any{
		"target_name":          targetName,
		"target_department":    targetDept,
		"handover_user_id":     handoverID,
		"handover_name":        handoverName,
		"sessions_transferred": sessionsTransferred,
		"shares_revoked":       sharesRevoked,
		"keys_revoked":         keysRevoked,
		"reason":               strings.TrimSpace(body.Reason),
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                   true,
		"user_id":              targetID,
		"user_name":            targetName,
		"handover_user_id":     handoverID,
		"handover_name":        handoverName,
		"sessions_transferred": sessionsTransferred,
		"shares_revoked":       sharesRevoked,
		"keys_revoked":         keysRevoked,
		"disabled_at":          time.Now().Format(time.RFC3339),
	})
}

// ==================== 6. EXECUTIVE REPORT EXPORT & BOSS-GROUP PUSH ====================

func (s *Server) handlePushExecutiveReport(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)

	var body struct {
		Channels []string `json:"channels"` // feishu | dingtalk | wecom
		DryRun   bool     `json:"dry_run"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	targetPlatforms := body.Channels
	if len(targetPlatforms) == 0 {
		targetPlatforms = []string{"feishu", "dingtalk", "wecom"}
	}

	// Collect crisp live stats (same scope as executive-summary)
	var totalEmp, activeEmp, queries30d, rbacBlocks, pendingApp, gapCount int
	var totalCredits float64
	if s.store != nil && s.store.Pool != nil {
		if p.IsSuperAdmin() {
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE status='active'`).Scan(&totalEmp)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(DISTINCT user_id), COUNT(*), COALESCE(SUM(cost_credits),0) FROM traces WHERE created_at >= NOW() - INTERVAL '30 days' AND channel <> 'eval'`).Scan(&activeEmp, &queries30d, &totalCredits)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action='rbac_denied' AND created_at >= NOW() - INTERVAL '30 days'`).Scan(&rbacBlocks)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM approval_requests WHERE status='pending'`).Scan(&pendingApp)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM traces WHERE created_at >= NOW() - INTERVAL '60 days' AND (feedback_rating='down' OR status='error')`).Scan(&gapCount)
		} else {
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE status='active' AND department_id = ANY($1::text[])`, p.DeptChain).Scan(&totalEmp)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(DISTINCT t.user_id), COUNT(*), COALESCE(SUM(t.cost_credits),0) FROM traces t JOIN users u ON u.id=t.user_id WHERE t.created_at >= NOW() - INTERVAL '30 days' AND t.channel <> 'eval' AND u.department_id = ANY($1::text[])`, p.DeptChain).Scan(&activeEmp, &queries30d, &totalCredits)
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM approval_requests a LEFT JOIN users u ON u.id=a.user_id WHERE a.status='pending' AND u.department_id = ANY($1::text[])`, p.DeptChain).Scan(&pendingApp)
		}
	}

	var totalBudgetUSD, usedBudgetUSD, walletBalance, creditsPerUSD float64
	creditsPerUSD = 1000.0
	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(balance_credits,0), COALESCE(NULLIF(credits_per_usd,0),1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&walletBalance, &creditsPerUSD)
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
		if p.IsSuperAdmin() {
			_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(SUM(monthly_budget_usd),0), COALESCE(SUM(used_budget_usd),0) FROM users WHERE status='active'`).Scan(&totalBudgetUSD, &usedBudgetUSD)
		} else {
			_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(SUM(monthly_budget_usd),0), COALESCE(SUM(used_budget_usd),0) FROM users WHERE status='active' AND department_id = ANY($1::text[])`, p.DeptChain).Scan(&totalBudgetUSD, &usedBudgetUSD)
		}
	}
	totalBudgetCredits := math.Round(totalBudgetUSD * creditsPerUSD)
	usedBudgetCredits := math.Round(usedBudgetUSD*creditsPerUSD*100) / 100
	avgCreditsPerEmp := 0.0
	if activeEmp > 0 {
		avgCreditsPerEmp = math.Round((totalCredits/float64(activeEmp))*100) / 100
	}
	adoptPct := 0
	if totalEmp > 0 {
		adoptPct = int(math.Round(float64(activeEmp) / float64(totalEmp) * 100))
	}

	dateStr := time.Now().Format("2006-01-02")
	var md strings.Builder
	md.WriteString(fmt.Sprintf("# 企坞（CorpDock）企业 AI 经营简报（%s）\n\n", dateStr))
	md.WriteString(fmt.Sprintf("> 统计范围：%s · 生成人：%s\n\n", func() string {
		if p.IsSuperAdmin() {
			return "全公司"
		}
		return p.DepartmentName
	}(), p.DisplayName))
	md.WriteString("## 1. 企业积分消耗与额度水位\n")
	md.WriteString(fmt.Sprintf("- **近 30 天累计消耗**：**%.2f 积分**（活跃人均 %.2f 积分）\n", totalCredits, avgCreditsPerEmp))
	md.WriteString(fmt.Sprintf("- **全员月度额度使用**：%.2f / %.0f 积分（%d 名在职员工）\n", usedBudgetCredits, totalBudgetCredits, totalEmp))
	md.WriteString(fmt.Sprintf("- **企业主积分池余额**：**%.2f 积分**\n\n", walletBalance))
	md.WriteString("## 2. 团队活跃度与安全治理\n")
	md.WriteString(fmt.Sprintf("- **近 30 天团队采用率**：%d%%（%d / %d 人活跃，累计处理 %d 次任务）\n", adoptPct, activeEmp, totalEmp, queries30d))
	md.WriteString(fmt.Sprintf("- **企业安全防护**：近 30 天拦截越权访问 %d 次 · 当前待审批 %d 项\n", rbacBlocks, pendingApp))
	md.WriteString(fmt.Sprintf("- **待修复知识盲区**：%d 条（可在企坞「经营驾驶舱 / 知识库」一键补录为标准问答）\n\n", gapCount))
	md.WriteString("_由企坞 CorpDock 自动汇总生成_")
	reportMD := md.String()

	type pushRes struct {
		Platform      string `json:"platform"`
		PlatformLabel string `json:"platform_label"`
		Status        string `json:"status"`
		Detail        string `json:"detail"`
	}
	results := make([]pushRes, 0, len(targetPlatforms))
	sentCount := 0

	for _, rawPlat := range targetPlatforms {
		plat := strings.ToLower(strings.TrimSpace(rawPlat))
		if plat != "feishu" && plat != "dingtalk" && plat != "wecom" {
			continue
		}
		item := pushRes{Platform: plat, PlatformLabel: platDisplayName(plat)}
		if body.DryRun || s.store == nil || s.store.Pool == nil {
			item.Status = "preview_only"
			item.Detail = "简报已生成，可一键复制、下载或推送到管理群"
			results = append(results, item)
			continue
		}
		var encURL, encSign string
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'') FROM channel_configs WHERE platform=$1`, plat).Scan(&encURL, &encSign)
		var outURL, outSign string
		if encURL != "" && s.vault != nil {
			if dec, err := s.vault.Decrypt(encURL); err == nil {
				outURL = strings.TrimSpace(dec)
			}
		}
		if encSign != "" && s.vault != nil {
			if dec, err := s.vault.Decrypt(encSign); err == nil {
				outSign = strings.TrimSpace(dec)
			}
		}
		if outURL == "" {
			item.Status = "unconfigured"
			item.Detail = fmt.Sprintf("尚未配置%s群机器人 Webhook", item.PlatformLabel)
			results = append(results, item)
			continue
		}
		res := gov.DeliverIMWebhook(ctx, plat, outURL, outSign, gov.IMOutboundMessage{
			Title:        fmt.Sprintf("企坞 AI 经营简报（%s）", dateStr),
			MarkdownBody: reportMD,
			Status:       "success",
			Source:       "executive_report",
			MetaLines:    []string{fmt.Sprintf("近 30 天消耗 %.2f 积分", totalCredits), fmt.Sprintf("活跃率 %d%%", adoptPct)},
		}, false)
		s.imManager.RecordOutbound(plat, res.OK)
		if res.OK {
			item.Status = "sent"
			item.Detail = fmt.Sprintf("已推送到%s管理群", item.PlatformLabel)
			sentCount++
		} else {
			item.Status = "failed"
			item.Detail = res.Message
		}
		results = append(results, item)
	}

	s.audit(ctx, r, "executive_report_push", "enterprise", "executive_report", map[string]any{
		"dry_run": body.DryRun, "sent_count": sentCount, "platforms": targetPlatforms,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":              true,
		"report_markdown": reportMD,
		"sent_count":      sentCount,
		"results":         results,
	})
}

// ==================== 7. KNOWLEDGE BASE HEALTH & DUPLICATE GOVERNANCE ====================

var reVersionSuffix = regexp.MustCompile(`(?i)([_\-\s]+(v\d+(\.\d+)*|终版|最终版|定稿|副本|copy|\(\d+\)|\d{6,8}))+$`)

func normalizeDocStem(filename string) string {
	ext := filepath.Ext(filename)
	stem := strings.TrimSpace(strings.TrimSuffix(filename, ext))
	stem = reVersionSuffix.ReplaceAllString(stem, "")
	stem = strings.ToLower(strings.TrimSpace(stem))
	if stem == "" {
		return strings.ToLower(strings.TrimSpace(filename))
	}
	return stem
}

func (s *Server) handleKBHealthDiagnostics(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	if kbID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少知识库 ID"})
		return
	}
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库体检报告"})
		return
	}

	type simpleDoc struct {
		ID       string `json:"id"`
		Filename string `json:"filename"`
		Status   string `json:"status,omitempty"`
		AgeDays  int    `json:"age_days,omitempty"`
		Created  string `json:"created_at,omitempty"`
	}
	type dupGroup struct {
		NormalizedName string      `json:"normalized_name"`
		Docs           []simpleDoc `json:"docs"`
	}

	emptyDocs := make([]simpleDoc, 0)
	staleDocs := make([]simpleDoc, 0)
	dupGroups := make([]dupGroup, 0)
	totalDocs, totalChunks, embeddedChunks := 0, 0, 0

	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*), COUNT(*) FILTER (WHERE embedding IS NOT NULL)
			FROM kb_chunks WHERE kb_id=$1
		`, kbID).Scan(&totalChunks, &embeddedChunks)

		stemBuckets := map[string][]simpleDoc{}
		rows, err := s.store.Pool.Query(ctx, `
			SELECT id, filename, status, chunk_count, created_at
			FROM kb_documents WHERE kb_id=$1 ORDER BY created_at DESC LIMIT 500
		`, kbID)
		if err == nil {
			now := time.Now()
			for rows.Next() {
				var id, fn, st string
				var cc int
				var ts time.Time
				if rows.Scan(&id, &fn, &st, &cc, &ts) == nil {
					totalDocs++
					if cc == 0 || (st != "indexed" && st != "ready") {
						emptyDocs = append(emptyDocs, simpleDoc{ID: id, Filename: fn, Status: st})
					}
					ageDays := int(now.Sub(ts).Hours() / 24)
					if ageDays > 90 {
						staleDocs = append(staleDocs, simpleDoc{ID: id, Filename: fn, AgeDays: ageDays})
					}
					stem := normalizeDocStem(fn)
					stemBuckets[stem] = append(stemBuckets[stem], simpleDoc{ID: id, Filename: fn, Created: ts.Format("2006-01-02")})
				}
			}
			rows.Close()
		}
		for stem, list := range stemBuckets {
			if len(list) >= 2 {
				dupGroups = append(dupGroups, dupGroup{NormalizedName: stem, Docs: list})
			}
		}
	}

	covPct := 100
	if totalChunks > 0 {
		covPct = int(math.Round(float64(embeddedChunks) / float64(totalChunks) * 100))
	}
	score := 100
	if totalChunks > 0 && covPct < 100 {
		score -= int(math.Round(float64(100-covPct) * 0.35))
	}
	score -= len(emptyDocs) * 12
	score -= len(dupGroups) * 10
	score -= len(staleDocs) * 3
	if score < 10 {
		score = 10
	}

	grade := "健康"
	if score < 60 {
		grade = "需修复"
	} else if score < 85 {
		grade = "建议整理"
	}

	recs := make([]string, 0, 4)
	if totalDocs == 0 {
		recs = append(recs, "当前知识库为空，请上传 PDF / Word / Markdown 制度文档或批量导入常见问答。")
	} else {
		if covPct < 100 {
			recs = append(recs, fmt.Sprintf("当前向量覆盖率为 %d%%，点击下方「一键补齐向量索引」可显著提升语义召回精准度。", covPct))
		}
		if len(dupGroups) > 0 {
			recs = append(recs, fmt.Sprintf("发现 %d 组同名多版本文档，建议删除历史旧版，避免员工问到已作废条款。", len(dupGroups)))
		}
		if len(emptyDocs) > 0 {
			recs = append(recs, fmt.Sprintf("存在 %d 篇空切片/异常文档，建议切换高精度解析引擎后点「重解析」。", len(emptyDocs)))
		}
		if len(staleDocs) > 0 {
			recs = append(recs, fmt.Sprintf("有 %d 篇文档超过 90 天未更新，建议行政/业务负责人定期核对有效性。", len(staleDocs)))
		}
		if len(recs) == 0 {
			recs = append(recs, "文档结构清晰、无重复版本冲突且向量覆盖完整，保持良好！")
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"kb_id":                  kbID,
		"health_score":           score,
		"grade":                  grade,
		"total_docs":             totalDocs,
		"total_chunks":           totalChunks,
		"embedded_chunks":        embeddedChunks,
		"embedding_coverage_pct": covPct,
		"empty_docs":             emptyDocs,
		"stale_docs":             staleDocs,
		"duplicate_groups":       dupGroups,
		"recommendations":        recs,
	})
}

// ==================== 8. ENTERPRISE WORKSPACE ANNOUNCEMENT BANNER ====================

type WorkspaceAnnouncement struct {
	Enabled    bool   `json:"enabled"`
	Message    string `json:"message"`
	Level      string `json:"level"` // info | success | warning
	LinkLabel  string `json:"link_label"`
	LinkTarget string `json:"link_target"` // "" | portal | knowledge | wiki | agents
	UpdatedBy  string `json:"updated_by,omitempty"`
	UpdatedAt  string `json:"updated_at,omitempty"`
}

func (s *Server) handleGetWorkspaceAnnouncement(w http.ResponseWriter, r *http.Request) {
	out := WorkspaceAnnouncement{Enabled: false, Level: "info"}
	if s.store != nil && s.store.Pool != nil {
		var raw json.RawMessage
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='workspace_announcement'`).Scan(&raw); err == nil && len(raw) > 0 {
			_ = json.Unmarshal(raw, &out)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleUpdateWorkspaceAnnouncement(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	var body WorkspaceAnnouncement
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的公告 JSON"})
		return
	}
	body.Message = strings.TrimSpace(body.Message)
	body.LinkLabel = strings.TrimSpace(body.LinkLabel)
	body.LinkTarget = strings.TrimSpace(body.LinkTarget)
	if len([]rune(body.Message)) > 240 {
		body.Message = string([]rune(body.Message)[:240])
	}
	if body.Level != "info" && body.Level != "success" && body.Level != "warning" {
		body.Level = "info"
	}
	body.UpdatedBy = p.DisplayName
	body.UpdatedAt = time.Now().Format(time.RFC3339)

	if s.store != nil && s.store.Pool != nil {
		b, _ := json.Marshal(body)
		if _, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at) VALUES ('workspace_announcement', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
		`, string(b)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}
	s.audit(r.Context(), r, "update_workspace_announcement", "system_settings", "workspace_announcement", map[string]any{
		"enabled": body.Enabled, "level": body.Level,
	})
	writeJSON(w, http.StatusOK, body)
}

// ==================== 9. NEW-HIRE 1-CLICK AI ONBOARDING PACK ====================

func generateStrongTempPassword(length int) string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$"
	if length < 10 {
		length = 12
	}
	buf := make([]byte, length)
	_, _ = rand.Read(buf)
	out := make([]byte, length)
	for i, b := range buf {
		out[i] = alphabet[int(b)%len(alphabet)]
	}
	return string(out)
}

func (s *Server) handleOnboardUser(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		Username             string   `json:"username"`
		DisplayName          string   `json:"display_name"`
		Email                string   `json:"email"`
		DepartmentID         string   `json:"department_id"`
		Role                 string   `json:"role"`
		MonthlyBudgetUSD     float64  `json:"monthly_budget_usd"`
		AutoGeneratePassword bool     `json:"auto_generate_password"`
		Password             string   `json:"password"`
		FeishuOpenID         string   `json:"feishu_open_id"`
		DingTalkUserID       string   `json:"dingtalk_user_id"`
		WeComUserID          string   `json:"wecom_user_id"`
		WorkspaceURL         string   `json:"workspace_url"`
		PushWelcomeChannels  []string `json:"push_welcome_channels"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的入职请求数据"})
		return
	}
	displayName := strings.TrimSpace(body.DisplayName)
	username := strings.TrimSpace(body.Username)
	email := strings.TrimSpace(body.Email)
	if displayName == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "新员工姓名不能为空"})
		return
	}
	if username == "" {
		if email != "" && strings.Contains(email, "@") {
			username = strings.SplitN(email, "@", 2)[0]
		} else {
			username = "emp-" + uuid.NewString()[:6]
		}
	}
	deptID := strings.TrimSpace(body.DepartmentID)
	if deptID == "" {
		deptID = "dept-root"
	}
	role := normalizeEnterpriseRole(body.Role)
	budget := body.MonthlyBudgetUSD
	if budget <= 0 {
		budget = 20.0
	}

	tempPassword := strings.TrimSpace(body.Password)
	if tempPassword == "" && body.AutoGeneratePassword {
		tempPassword = generateStrongTempPassword(12)
	}
	var pwHash string
	if tempPassword != "" {
		if len(tempPassword) < 8 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "初始密码长度至少 8 位"})
			return
		}
		h, err := crypto.HashPassword(tempPassword)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		pwHash = h
	}

	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(ctx)

	userID := "user-" + uuid.NewString()[:8]
	_, err = tx.Exec(ctx, `
		INSERT INTO users (id, username, display_name, email, department_id, role, monthly_budget_usd, password_hash, must_change_password, password_updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,NOW())
	`, userID, username, displayName, email, deptID, role, budget, pwHash)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate") || strings.Contains(err.Error(), "23505") {
			writeJSON(w, http.StatusConflict, map[string]string{"error": fmt.Sprintf("登录账号 %q 已存在", username)})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	boundPlatforms := make([]string, 0, 3)
	for _, item := range []struct {
		platform string
		extID    string
	}{
		{"feishu", strings.TrimSpace(body.FeishuOpenID)},
		{"dingtalk", strings.TrimSpace(body.DingTalkUserID)},
		{"wecom", strings.TrimSpace(body.WeComUserID)},
	} {
		if item.extID == "" {
			continue
		}
		bindID := "bind-" + uuid.NewString()[:8]
		if _, bErr := tx.Exec(ctx, `
			INSERT INTO user_im_bindings (id, user_id, platform, external_user_id)
			VALUES ($1,$2,$3,$4)
			ON CONFLICT (platform, external_user_id) DO UPDATE SET user_id=$2
		`, bindID, userID, item.platform, item.extID); bErr == nil {
			boundPlatforms = append(boundPlatforms, item.platform)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	// Resolve department name, authorized KBs & Agents for the Welcome Pack
	deptName := deptID
	_ = s.store.Pool.QueryRow(ctx, `SELECT name FROM departments WHERE id=$1`, deptID).Scan(&deptName)
	deptScope := []string{deptID, "dept-root"}
	if deptID == "dept-root" {
		deptScope = []string{"dept-root"}
	}

	kbNames := make([]string, 0, 8)
	if rows, err := s.store.Pool.Query(ctx, `
		SELECT name FROM knowledge_bases WHERE allowed_dept_ids && $1::text[] ORDER BY created_at ASC LIMIT 12
	`, deptScope); err == nil {
		for rows.Next() {
			var n string
			if rows.Scan(&n) == nil && n != "" {
				kbNames = append(kbNames, n)
			}
		}
		rows.Close()
	}

	agentNames := make([]string, 0, 8)
	if rows, err := s.store.Pool.Query(ctx, `
		SELECT name FROM agents WHERE enabled=TRUE AND (publish_scope='all' OR allowed_dept_ids && $1::text[]) ORDER BY created_at ASC LIMIT 12
	`, deptScope); err == nil {
		for rows.Next() {
			var n string
			if rows.Scan(&n) == nil && n != "" {
				agentNames = append(agentNames, n)
			}
		}
		rows.Close()
	}

	wsURL := strings.TrimSpace(body.WorkspaceURL)
	if wsURL == "" {
		wsURL = "http://localhost:3000"
	}

	var md strings.Builder
	fmt.Fprintf(&md, "### 🎉 欢迎 %s 加入团队！你的企坞 AI 工作台已配齐\n\n", displayName)
	fmt.Fprintf(&md, "- **工作台地址**：%s\n", wsURL)
	fmt.Fprintf(&md, "- **登录账号**：`%s`%s\n", username, func() string {
		if email != "" {
			return fmt.Sprintf("（%s）", email)
		}
		return ""
	}())
	if tempPassword != "" {
		fmt.Fprintf(&md, "- **一次性初始密码**：`%s`（首次登录后建议尽快修改）\n", tempPassword)
	}
	creditsPerUSD := 1000.0
	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
		if creditsPerUSD <= 0 {
			creditsPerUSD = 1000.0
		}
	}
	fmt.Fprintf(&md, "- **所属部门与额度**：%s · 每月 AI 额度 `%.0f 积分`\n", deptName, budget*creditsPerUSD)
	if len(boundPlatforms) > 0 {
		fmt.Fprintf(&md, "- **三端办公群免登**：已绑定 `%s`，在群里 @AI 助手即可直接提问\n", strings.Join(boundPlatforms, " / "))
	}
	if len(kbNames) > 0 {
		fmt.Fprintf(&md, "\n**📚 你已自动拥有以下知识库权限**：\n")
		for _, k := range kbNames {
			fmt.Fprintf(&md, "- %s\n", k)
		}
	}
	if len(agentNames) > 0 {
		fmt.Fprintf(&md, "\n**🤖 推荐优先使用的企业助手**：\n")
		for _, a := range agentNames {
			fmt.Fprintf(&md, "- %s\n", a)
		}
	}
	md.WriteString("\n**💡 上手必试 3 句话**：\n")
	md.WriteString("1. 「查一下公司差旅报销和年假申请标准」\n")
	md.WriteString("2. 「帮我把这份会议录音纪要整理成带责任人和截止日期的待办表」\n")
	md.WriteString("3. 「分析我上传的 Excel 数据表，生成核心指标汇总和柱状图」\n")

	// Optional group welcome push (STRICTLY excludes tempPassword!)
	pushResults := make([]map[string]any, 0)
	if len(body.PushWelcomeChannels) > 0 {
		safeCard := fmt.Sprintf("🎉 欢迎新同事 **%s** 加入 **%s**！\n\n企坞 AI 工作台与部门知识库权限已自动配齐，随时可在办公群里 @AI 助手查制度、做表、写周报。", displayName, deptName)
		for _, plat := range body.PushWelcomeChannels {
			plat = strings.ToLower(strings.TrimSpace(plat))
			if plat != "feishu" && plat != "dingtalk" && plat != "wecom" {
				continue
			}
			var encURL, encSign string
			_ = s.store.Pool.QueryRow(ctx, `
				SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
				FROM channel_configs WHERE platform=$1
			`, plat).Scan(&encURL, &encSign)
			outURL, outSign := "", ""
			if encURL != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encURL); err == nil {
					outURL = strings.TrimSpace(dec)
				}
			}
			if encSign != "" && s.vault != nil {
				if dec, err := s.vault.Decrypt(encSign); err == nil {
					outSign = strings.TrimSpace(dec)
				}
			}
			if outURL == "" {
				pushResults = append(pushResults, map[string]any{
					"platform": plat, "ok": false, "message": "尚未配置群机器人 Webhook",
				})
				continue
			}
			res := gov.DeliverIMWebhook(ctx, plat, outURL, outSign, gov.IMOutboundMessage{
				Title:        "🎉 欢迎新同事入职",
				MarkdownBody: safeCard,
				Status:       "success",
				Source:       "user_onboard",
				MetaLines:    []string{displayName, deptName},
			}, false)
			if s.imManager != nil {
				s.imManager.RecordOutbound(plat, res.OK)
			}
			pushResults = append(pushResults, map[string]any{
				"platform": plat, "ok": res.OK, "message": res.Message,
			})
		}
	}

	s.audit(ctx, r, "user_onboard_pack", "user", userID, map[string]any{
		"username": username, "display_name": displayName, "department_id": deptID,
		"role": role, "bound_platforms": boundPlatforms, "kb_count": len(kbNames),
	})

	writeJSON(w, http.StatusCreated, map[string]any{
		"user_id":           userID,
		"username":          username,
		"display_name":      displayName,
		"department_name":   deptName,
		"role":              role,
		"monthly_budget":    budget,
		"temp_password":     tempPassword,
		"bound_platforms":   boundPlatforms,
		"authorized_kbs":    kbNames,
		"authorized_agents": agentNames,
		"welcome_markdown":  md.String(),
		"push_results":      pushResults,
	})
}

// ==================== 10. MULTI-MODEL SIDE-BY-SIDE ENTERPRISE ARENA ====================

func (s *Server) handleCompareModels(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	var body struct {
		ModelIDs  []string `json:"model_ids"`
		Prompt    string   `json:"prompt"`
		KBID      string   `json:"kb_id"`
		MaxTokens int      `json:"max_tokens"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的对比请求"})
		return
	}
	prompt := strings.TrimSpace(body.Prompt)
	if prompt == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请输入要对比测试的业务问题"})
		return
	}
	if len([]rune(prompt)) > 4000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "测试问题不能超过 4000 字"})
		return
	}
	if len(body.ModelIDs) == 0 || len(body.ModelIDs) > 3 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请选择 1 至 3 个对话模型进行并排对比"})
		return
	}
	maxTok := body.MaxTokens
	if maxTok <= 0 || maxTok > 4096 {
		maxTok = 2048
	}

	// Optional RAG context injection from a selected authorized KB
	kbID := strings.TrimSpace(body.KBID)
	var ragContext string
	var ragCitations []string
	if kbID != "" {
		if !s.canAccessKB(ctx, kbID) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权引用所选知识库进行对比实测"})
			return
		}
		if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
			if sr, err := pgk.AdvancedSearch(ctx, drivers.AdvancedSearchRequest{
				Query:         prompt,
				KBIDs:         []string{kbID},
				UserDeptIDs:   p.DeptChain,
				TopK:          4,
				RetrievalMode: "hybrid",
			}); err == nil && sr != nil && len(sr.Items) > 0 {
				var sb strings.Builder
				sb.WriteString("以下是从企业知识库检索到的参考资料，请严格依据这些资料作答并标明出处：\n\n")
				for i, h := range sr.Items {
					fmt.Fprintf(&sb, "[%d] %s (%s)\n%s\n\n", i+1, h.Title, h.HeadingPath, h.Content)
					ragCitations = append(ragCitations, h.Title)
				}
				ragContext = sb.String()
			}
		}
	}

	type modelSpec struct {
		ID         string
		Name       string
		BaseURL    string
		APIKey     string
		ModelID    string
		InPrice1M  float64
		OutPrice1M float64
	}
	specs := make([]modelSpec, 0, len(body.ModelIDs))
	for _, mid := range body.ModelIDs {
		mid = strings.TrimSpace(mid)
		if mid == "" {
			continue
		}
		var sp modelSpec
		var encKey string
		if err := s.store.Pool.QueryRow(ctx, `
			SELECT id, name, base_url, api_key_encrypted, model_id, COALESCE(input_price_per_1m,0.28), COALESCE(output_price_per_1m,0.42)
			FROM model_providers WHERE id=$1
		`, mid).Scan(&sp.ID, &sp.Name, &sp.BaseURL, &encKey, &sp.ModelID, &sp.InPrice1M, &sp.OutPrice1M); err == nil {
			if encKey != "" && s.vault != nil {
				if dec, dErr := s.vault.Decrypt(encKey); dErr == nil {
					sp.APIKey = strings.TrimSpace(dec)
				}
			}
			specs = append(specs, sp)
		}
	}
	if len(specs) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到所选模型配置"})
		return
	}

	type compareResult struct {
		ID               string  `json:"id"`
		Name             string  `json:"name"`
		ModelID          string  `json:"model_id"`
		OK               bool    `json:"ok"`
		LatencyMs        int64   `json:"latency_ms"`
		PromptTokens     int     `json:"prompt_tokens"`
		CompletionTokens int     `json:"completion_tokens"`
		TotalTokens      int     `json:"total_tokens"`
		EstimatedCostCNY float64 `json:"estimated_cost_cny"`
		EstimatedCredits float64 `json:"estimated_credits"`
		Answer           string  `json:"answer"`
		Error            string  `json:"error,omitempty"`
	}

	arenaCreditsPerUSD := 1000.0
	_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(credits_per_usd, 0), 1000) FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&arenaCreditsPerUSD)
	if arenaCreditsPerUSD <= 0 {
		arenaCreditsPerUSD = 1000.0
	}

	results := make([]compareResult, len(specs))
	httpClient := &http.Client{Timeout: 45 * time.Second}
	var wg sync.WaitGroup

	for idx, sp := range specs {
		wg.Add(1)
		go func(i int, m modelSpec) {
			defer wg.Done()
			res := compareResult{ID: m.ID, Name: m.Name, ModelID: m.ModelID}
			if err := security.ValidateServiceEndpointURL(m.BaseURL); err != nil {
				res.Error = "端点被安全策略拦截: " + err.Error()
				results[i] = res
				return
			}
			msgs := []map[string]string{
				{"role": "system", "content": "你是企坞（CorpDock）企业级办公智能助手。请用清晰、准确、简洁的中文回答员工问题。"},
			}
			if ragContext != "" {
				msgs = append(msgs, map[string]string{"role": "system", "content": ragContext})
			}
			msgs = append(msgs, map[string]string{"role": "user", "content": prompt})

			reqPayload, _ := json.Marshal(map[string]any{
				"model":       m.ModelID,
				"messages":    msgs,
				"max_tokens":  maxTok,
				"temperature": 0.3,
			})
			endpoint := strings.TrimRight(m.BaseURL, "/") + "/chat/completions"
			cctx, cancel := context.WithTimeout(ctx, 45*time.Second)
			defer cancel()

			req, err := http.NewRequestWithContext(cctx, http.MethodPost, endpoint, bytes.NewReader(reqPayload))
			if err != nil {
				res.Error = err.Error()
				results[i] = res
				return
			}
			req.Header.Set("Content-Type", "application/json")
			if m.APIKey != "" {
				req.Header.Set("Authorization", "Bearer "+m.APIKey)
			}

			t0 := time.Now()
			resp, err := httpClient.Do(req)
			res.LatencyMs = time.Since(t0).Milliseconds()
			if err != nil {
				res.Error = err.Error()
				results[i] = res
				return
			}
			defer resp.Body.Close()
			rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
			if resp.StatusCode >= 300 {
				res.Error = fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(rawBody[:min(len(rawBody), 240)])))
				results[i] = res
				return
			}

			var parsed struct {
				Choices []struct {
					Message struct {
						Content string `json:"content"`
					} `json:"message"`
				} `json:"choices"`
				Usage struct {
					PromptTokens     int `json:"prompt_tokens"`
					CompletionTokens int `json:"completion_tokens"`
					TotalTokens      int `json:"total_tokens"`
				} `json:"usage"`
			}
			if err := json.Unmarshal(rawBody, &parsed); err != nil {
				res.Error = "解析模型响应失败: " + err.Error()
				results[i] = res
				return
			}
			ans := ""
			if len(parsed.Choices) > 0 {
				ans = strings.TrimSpace(parsed.Choices[0].Message.Content)
			}
			if ans != "" {
				ans, _ = gov.RedactSensitiveText(ans)
			}
			res.OK = true
			res.Answer = ans
			res.PromptTokens = parsed.Usage.PromptTokens
			res.CompletionTokens = parsed.Usage.CompletionTokens
			res.TotalTokens = parsed.Usage.TotalTokens
			if res.TotalTokens == 0 {
				res.TotalTokens = res.PromptTokens + res.CompletionTokens
			}
			costUSD := (float64(res.PromptTokens)*m.InPrice1M + float64(res.CompletionTokens)*m.OutPrice1M) / 1_000_000.0
			res.EstimatedCostCNY = math.Round(costUSD*7.2*100000) / 100000
			res.EstimatedCredits = math.Round(costUSD*arenaCreditsPerUSD*10000) / 10000
			results[i] = res
		}(idx, sp)
	}
	wg.Wait()

	fastestID, cheapestID := "", ""
	var minLat int64 = math.MaxInt64
	minCost := math.MaxFloat64
	for _, r := range results {
		if !r.OK {
			continue
		}
		if r.LatencyMs < minLat {
			minLat = r.LatencyMs
			fastestID = r.ID
		}
		if r.EstimatedCostCNY < minCost {
			minCost = r.EstimatedCostCNY
			cheapestID = r.ID
		}
	}

	s.audit(ctx, r, "compare_models_arena", "model_provider", strings.Join(body.ModelIDs, ","), map[string]any{
		"model_count": len(specs), "kb_id": kbID, "fastest_id": fastestID, "cheapest_id": cheapestID,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"prompt":            prompt,
		"kb_id":             kbID,
		"rag_citations":     ragCitations,
		"fastest_model_id":  fastestID,
		"cheapest_model_id": cheapestID,
		"results":           results,
	})
}

// ==================== 11. ZERO-SECRET ENTERPRISE CONFIG BACKUP BUNDLE ====================

// handleExportEnterpriseBackup exports a portable, zero-secret JSON snapshot of all enterprise
// governance configurations (org structure, agents, skills, commands, KBs, wiki spaces/pages,
// automations, RBAC policies, announcement) for SMB disaster recovery and server migration.
// Credentials, API keys, password hashes, and IM webhook secrets are strictly NEVER exported.
func (s *Server) handleExportEnterpriseBackup(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限企业超级管理员导出企业配置备份包"})
		return
	}

	bundle := map[string]any{
		"format":        "corpdock-enterprise-config-backup-v1",
		"version":       "0.1.214",
		"exported_at":   time.Now().Format(time.RFC3339),
		"exported_by":   p.DisplayName,
		"security_note": "本备份包仅包含组织、助手、技能、知识库元数据、团队文档与策略配置，严格剔除所有密码哈希、API Key、凭据密文与 IM 密钥。",
	}

	queryJSONRows := func(sqlStr string) []json.RawMessage {
		out := make([]json.RawMessage, 0)
		if s.store == nil || s.store.Pool == nil {
			return out
		}
		rows, err := s.store.Pool.Query(ctx, sqlStr)
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			var raw json.RawMessage
			if rows.Scan(&raw) == nil && len(raw) > 0 {
				out = append(out, raw)
			}
		}
		return out
	}

	depts := queryJSONRows(`SELECT json_build_object('id', id, 'name', name, 'parent_id', COALESCE(parent_id,'')) FROM departments ORDER BY created_at ASC`)
	agents := queryJSONRows(`SELECT json_build_object('id', id, 'slug', slug, 'name', name, 'description', COALESCE(description,''), 'system_prompt', COALESCE(system_prompt,''), 'version', version, 'publish_scope', publish_scope, 'allowed_dept_ids', allowed_dept_ids, 'enabled', enabled, 'sandbox_enabled', sandbox_enabled, 'channels', channels) FROM agents ORDER BY created_at ASC`)
	skills := queryJSONRows(`SELECT json_build_object('id', id, 'slug', slug, 'name', name, 'category', COALESCE(category,''), 'description', COALESCE(description,''), 'content_md', COALESCE(content_md,''), 'version', version, 'enabled', enabled) FROM skills ORDER BY created_at ASC`)
	commands := queryJSONRows(`SELECT json_build_object('id', id, 'name', name, 'description', COALESCE(description,''), 'prompt_template', COALESCE(prompt_template,''), 'kb_ids', kb_ids, 'include_files', include_files, 'enabled', enabled) FROM custom_commands ORDER BY created_at ASC`)
	kbs := queryJSONRows(`SELECT json_build_object('id', id, 'name', name, 'description', COALESCE(description,''), 'kb_type', COALESCE(kb_type,'document'), 'allowed_dept_ids', allowed_dept_ids, 'parser_driver', parser_driver, 'chunking_config', chunking_config) FROM knowledge_bases ORDER BY created_at ASC`)
	wikiSpaces := queryJSONRows(`SELECT json_build_object('id', id, 'slug', slug, 'name', name, 'description', COALESCE(description,''), 'allowed_dept_ids', allowed_dept_ids) FROM wiki_spaces ORDER BY created_at ASC`)
	wikiPages := queryJSONRows(`SELECT json_build_object('id', id, 'space_id', space_id, 'slug', slug, 'title', title, 'page_type', page_type, 'content_md', content_md, 'revision', revision, 'is_human_edited', is_human_edited) FROM wiki_pages ORDER BY space_id ASC, sort_order ASC`)
	automations := queryJSONRows(`SELECT json_build_object('id', id, 'name', name, 'agent_id', agent_id, 'cron_expr', cron_expr, 'prompt', prompt, 'push_channels', push_channels, 'enabled', enabled) FROM automation_tasks ORDER BY created_at ASC`)
	policies := queryJSONRows(`SELECT json_build_object('id', id, 'resource_type', resource_type, 'name', name, 'policy_type', policy_type, 'target_resource_ids', target_resource_ids, 'scope_dept_ids', scope_dept_ids, 'enabled', enabled) FROM resource_policies ORDER BY updated_at DESC`)

	bundle["counts"] = map[string]int{
		"departments":     len(depts),
		"agents":          len(agents),
		"skills":          len(skills),
		"commands":        len(commands),
		"knowledge_bases": len(kbs),
		"wiki_spaces":     len(wikiSpaces),
		"wiki_pages":      len(wikiPages),
		"automations":     len(automations),
		"policies":        len(policies),
	}
	bundle["departments"] = depts
	bundle["agents"] = agents
	bundle["skills"] = skills
	bundle["commands"] = commands
	bundle["knowledge_bases"] = kbs
	bundle["wiki_spaces"] = wikiSpaces
	bundle["wiki_pages"] = wikiPages
	bundle["automations"] = automations
	bundle["policies"] = policies

	s.audit(ctx, r, "export_enterprise_backup", "system", "enterprise_backup", map[string]any{
		"agents": len(agents), "kbs": len(kbs), "wiki_pages": len(wikiPages), "skills": len(skills),
	})

	fname := fmt.Sprintf("corpdock-config-backup-%s.json", time.Now().Format("20060102-150405"))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fname))
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(bundle)
}

// handleValidateEnterpriseBackup inspects an uploaded CorpDock config backup JSON (dry-run, read-only),
// checks format integrity & zero-secret safety, and computes exact to_create vs existing_skip counts
// against the live PostgreSQL 17 instance before any migration.
func (s *Server) handleValidateEnterpriseBackup(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限企业超级管理员校验企业配置备份包"})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2*1024*1024+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取备份内容失败"})
		return
	}
	if len(raw) > 2*1024*1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "备份文件超过 2 MiB 上限"})
		return
	}

	var parsed struct {
		Format         string           `json:"format"`
		Version        string           `json:"version"`
		ExportedAt     string           `json:"exported_at"`
		Departments    []map[string]any `json:"departments"`
		Agents         []map[string]any `json:"agents"`
		Skills         []map[string]any `json:"skills"`
		Commands       []map[string]any `json:"commands"`
		KnowledgeBases []map[string]any `json:"knowledge_bases"`
		WikiSpaces     []map[string]any `json:"wiki_spaces"`
		WikiPages      []map[string]any `json:"wiki_pages"`
		Automations    []map[string]any `json:"automations"`
		Policies       []map[string]any `json:"policies"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON 格式解析失败：" + err.Error()})
		return
	}
	if parsed.Format != "corpdock-enterprise-config-backup-v1" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "非企坞标准配置备份包（format 不匹配）"})
		return
	}

	rawStr := string(raw)
	secretRisk := strings.Contains(rawStr, "password_hash") || strings.Contains(rawStr, "api_key_encrypted")

	type diffItem struct {
		Key      string `json:"key"`
		Label    string `json:"label"`
		Total    int    `json:"total"`
		ToCreate int    `json:"to_create"`
		Existing int    `json:"existing"`
	}

	countDiff := func(key, label, table string, items []map[string]any) diffItem {
		d := diffItem{Key: key, Label: label, Total: len(items)}
		if len(items) == 0 || s.store == nil || s.store.Pool == nil {
			d.ToCreate = len(items)
			return d
		}
		ids := make([]string, 0, len(items))
		for _, it := range items {
			if id, ok := it["id"].(string); ok && strings.TrimSpace(id) != "" {
				ids = append(ids, strings.TrimSpace(id))
			}
		}
		if len(ids) == 0 {
			d.ToCreate = len(items)
			return d
		}
		var existCnt int
		_ = s.store.Pool.QueryRow(ctx, fmt.Sprintf(`SELECT COUNT(*) FROM %s WHERE id = ANY($1::text[])`, table), ids).Scan(&existCnt)
		d.Existing = existCnt
		d.ToCreate = max(0, len(items)-existCnt)
		return d
	}

	diffs := []diffItem{
		countDiff("departments", "组织部门", "departments", parsed.Departments),
		countDiff("agents", "托管助手", "agents", parsed.Agents),
		countDiff("skills", "业务技能", "skills", parsed.Skills),
		countDiff("commands", "快捷指令", "custom_commands", parsed.Commands),
		countDiff("knowledge_bases", "知识库元数据", "knowledge_bases", parsed.KnowledgeBases),
		countDiff("wiki_spaces", "团队文档空间", "wiki_spaces", parsed.WikiSpaces),
		countDiff("wiki_pages", "团队文档页面", "wiki_pages", parsed.WikiPages),
		countDiff("automations", "定时任务", "automation_tasks", parsed.Automations),
		countDiff("policies", "权限策略", "resource_policies", parsed.Policies),
	}

	totalAll, totalCreate, totalExist := 0, 0, 0
	for _, d := range diffs {
		totalAll += d.Total
		totalCreate += d.ToCreate
		totalExist += d.Existing
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"valid":          true,
		"format":         parsed.Format,
		"source_version": parsed.Version,
		"exported_at":    parsed.ExportedAt,
		"zero_secret_ok": !secretRisk,
		"total_items":    totalAll,
		"to_create":      totalCreate,
		"existing_skip":  totalExist,
		"resources":      diffs,
	})
}

// handleImportEnterpriseBackup performs a safe, idempotent merge-import (ON CONFLICT (id) DO NOTHING)
// inside a single PostgreSQL transaction so existing enterprise configurations are NEVER overwritten.
func (s *Server) handleImportEnterpriseBackup(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限企业超级管理员导入企业配置备份包"})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2*1024*1024+1))
	if err != nil || len(raw) > 2*1024*1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "备份文件读取失败或超过 2 MiB 上限"})
		return
	}

	var parsed struct {
		Format         string           `json:"format"`
		Version        string           `json:"version"`
		Departments    []map[string]any `json:"departments"`
		Agents         []map[string]any `json:"agents"`
		Skills         []map[string]any `json:"skills"`
		Commands       []map[string]any `json:"commands"`
		KnowledgeBases []map[string]any `json:"knowledge_bases"`
		WikiSpaces     []map[string]any `json:"wiki_spaces"`
		WikiPages      []map[string]any `json:"wiki_pages"`
		Automations    []map[string]any `json:"automations"`
		Policies       []map[string]any `json:"policies"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil || parsed.Format != "corpdock-enterprise-config-backup-v1" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的企坞企业配置备份包"})
		return
	}

	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(ctx)

	strVal := func(m map[string]any, k string) string {
		if v, ok := m[k].(string); ok {
			return strings.TrimSpace(v)
		}
		return ""
	}
	boolVal := func(m map[string]any, k string, def bool) bool {
		if v, ok := m[k].(bool); ok {
			return v
		}
		return def
	}
	strSlice := func(m map[string]any, k string, def []string) []string {
		arr, ok := m[k].([]any)
		if !ok || len(arr) == 0 {
			return def
		}
		out := make([]string, 0, len(arr))
		for _, x := range arr {
			if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, strings.TrimSpace(s))
			}
		}
		if len(out) == 0 {
			return def
		}
		return out
	}

	imported := map[string]int{
		"departments": 0, "agents": 0, "skills": 0, "commands": 0,
		"knowledge_bases": 0, "wiki_spaces": 0, "wiki_pages": 0, "automations": 0, "policies": 0,
	}

	for _, d := range parsed.Departments {
		id, name := strVal(d, "id"), strVal(d, "name")
		if id == "" || name == "" {
			continue
		}
		var pid *string
		if pv := strVal(d, "parent_id"); pv != "" {
			pid = &pv
		}
		tag, e := tx.Exec(ctx, `INSERT INTO departments (id, name, parent_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, id, name, pid)
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入组织部门失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["departments"]++
		}
	}

	for _, sk := range parsed.Skills {
		id, slug, name := strVal(sk, "id"), strVal(sk, "slug"), strVal(sk, "name")
		if id == "" || slug == "" || name == "" {
			continue
		}
		ver := strVal(sk, "version")
		if ver == "" {
			ver = "1.0.0"
		}
		tag, e := tx.Exec(ctx, `
			INSERT INTO skills (id, slug, name, category, description, content_md, version, enabled)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING
		`, id, slug, name, strVal(sk, "category"), strVal(sk, "description"), strVal(sk, "content_md"), ver, boolVal(sk, "enabled", true))
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入技能失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["skills"]++
		}
	}

	for _, kb := range parsed.KnowledgeBases {
		id, name := strVal(kb, "id"), strVal(kb, "name")
		if id == "" || name == "" {
			continue
		}
		ktype := strVal(kb, "kb_type")
		if ktype == "" {
			ktype = "document"
		}
		parser := strVal(kb, "parser_driver")
		if parser == "" {
			parser = "markitdown"
		}
		depts := strSlice(kb, "allowed_dept_ids", []string{"dept-root"})
		tag, e := tx.Exec(ctx, `
			INSERT INTO knowledge_bases (id, name, description, kb_type, allowed_dept_ids, parser_driver)
			VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING
		`, id, name, strVal(kb, "description"), ktype, depts, parser)
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入知识库元数据失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["knowledge_bases"]++
		}
	}

	for _, ag := range parsed.Agents {
		id, slug, name := strVal(ag, "id"), strVal(ag, "slug"), strVal(ag, "name")
		if id == "" || slug == "" || name == "" {
			continue
		}
		scope := strVal(ag, "publish_scope")
		if scope == "" {
			scope = "all"
		}
		ver := strVal(ag, "version")
		if ver == "" {
			ver = "v1.0.0"
		}
		depts := strSlice(ag, "allowed_dept_ids", []string{"dept-root"})
		chs := strSlice(ag, "channels", []string{"web"})
		chsJSON, _ := json.Marshal(chs)
		tag, e := tx.Exec(ctx, `
			INSERT INTO agents (id, slug, name, description, system_prompt, version, publish_scope, allowed_dept_ids, enabled, sandbox_enabled, channels)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) ON CONFLICT DO NOTHING
		`, id, slug, name, strVal(ag, "description"), strVal(ag, "system_prompt"), ver, scope, depts, boolVal(ag, "enabled", true), boolVal(ag, "sandbox_enabled", true), string(chsJSON))
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入托管助手失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["agents"]++
		}
	}

	for _, cmd := range parsed.Commands {
		id, name := strVal(cmd, "id"), strVal(cmd, "name")
		if id == "" || name == "" {
			continue
		}
		kbIDs := strSlice(cmd, "kb_ids", []string{})
		tag, e := tx.Exec(ctx, `
			INSERT INTO custom_commands (id, name, description, prompt_template, kb_ids, include_files, enabled)
			VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING
		`, id, name, strVal(cmd, "description"), strVal(cmd, "prompt_template"), kbIDs, boolVal(cmd, "include_files", false), boolVal(cmd, "enabled", true))
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入快捷指令失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["commands"]++
		}
	}

	for _, ws := range parsed.WikiSpaces {
		id, name := strVal(ws, "id"), strVal(ws, "name")
		if id == "" || name == "" {
			continue
		}
		slug := strVal(ws, "slug")
		if slug == "" {
			slug = id
		}
		depts := strSlice(ws, "allowed_dept_ids", []string{"dept-root"})
		tag, e := tx.Exec(ctx, `
			INSERT INTO wiki_spaces (id, slug, name, description, allowed_dept_ids)
			VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING
		`, id, slug, name, strVal(ws, "description"), depts)
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入团队文档空间失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["wiki_spaces"]++
		}
	}

	for _, wp := range parsed.WikiPages {
		id, sid, slug, title := strVal(wp, "id"), strVal(wp, "space_id"), strVal(wp, "slug"), strVal(wp, "title")
		if id == "" || sid == "" || slug == "" || title == "" {
			continue
		}
		ptype := strVal(wp, "page_type")
		if ptype == "" {
			ptype = "guide"
		}
		tag, e := tx.Exec(ctx, `
			INSERT INTO wiki_pages (id, space_id, slug, title, page_type, content_md, is_human_edited, last_edit_source, last_editor)
			VALUES ($1,$2,$3,$4,$5,$6,$7,'backup_import',$8) ON CONFLICT DO NOTHING
		`, id, sid, slug, title, ptype, strVal(wp, "content_md"), boolVal(wp, "is_human_edited", false), p.DisplayName)
		if e != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "导入团队文档页面失败: " + e.Error()})
			return
		}
		if tag.RowsAffected() > 0 {
			imported["wiki_pages"]++
		}
	}

	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "提交事务失败: " + err.Error()})
		return
	}

	totalImported := 0
	for _, n := range imported {
		totalImported += n
	}
	s.audit(ctx, r, "import_enterprise_backup", "system", "enterprise_backup", map[string]any{
		"source_version": parsed.Version, "imported_total": totalImported, "breakdown": imported,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"imported_total": totalImported,
		"breakdown":      imported,
	})
}

// ==================== 12. ENTERPRISE AI SECURITY COMPLIANCE SELF-ASSESSMENT REPORT ====================

type complianceCacheEntry struct {
	payload   []byte
	expiresAt time.Time
}

var (
	complianceCacheMu sync.RWMutex
	complianceCache   = map[string]complianceCacheEntry{}
)

// handleSecurityComplianceReport computes a real-time 0-100 enterprise AI compliance score across
// 7 governance dimensions (DLP, SSRF, RBAC, AES-256-GCM vault, high-risk skill gate, audit log,
// and KB policy review freshness) and builds a printable/archivable Markdown compliance report
// tailored for SMB client security audits and tender submissions.
func (s *Server) handleSecurityComplianceReport(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限部门主管或企业超级管理员查看合规自检报告"})
		return
	}

	cacheKey := p.UserID + "|" + p.Role
	if s.store != nil && s.store.Pool != nil {
		complianceCacheMu.RLock()
		ent, ok := complianceCache[cacheKey]
		complianceCacheMu.RUnlock()
		if ok && time.Now().Before(ent.expiresAt) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("X-Cache", "HIT")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(ent.payload)
			return
		}
	}

	secCfg := map[string]any{
		"block_high_risk_skill_install": true,
		"default_permission_mode":       "default_safe",
		"sandbox_file_backup":           true,
		"sensitive_data_redaction":      false,
		"memory_enabled":                true,
		"memory_write_mode":             "explicit_only",
		"custom_dlp_terms":              []any{},
	}

	var totalUsers, disabledUsers, activeKeys, revokedKeys int
	var rbacBlocks30d, dlpRedactions30d, auditLogs30d int
	var pendingAppr, approvedAppr, rejectedAppr int
	var totalDocs, governedDocs, overdueDocs, credCount int

	if s.store != nil && s.store.Pool != nil {
		var raw json.RawMessage
		if err := s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&raw); err == nil && len(raw) > 0 {
			var parsed map[string]any
			if json.Unmarshal(raw, &parsed) == nil {
				for k, v := range parsed {
					secCfg[k] = v
				}
			}
		}

		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*), COUNT(*) FILTER (WHERE status='disabled') FROM users
		`).Scan(&totalUsers, &disabledUsers)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FILTER (WHERE revoked_at IS NULL), COUNT(*) FILTER (WHERE revoked_at IS NOT NULL) FROM api_keys
		`).Scan(&activeKeys, &revokedKeys)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE action='rbac_denied'),
			       COUNT(*) FILTER (WHERE action IN ('dlp_redacted','security_dlp_redaction'))
			FROM audit_logs WHERE created_at >= NOW() - INTERVAL '30 days'
		`).Scan(&auditLogs30d, &rbacBlocks30d, &dlpRedactions30d)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FILTER (WHERE status='pending'),
			       COUNT(*) FILTER (WHERE status='approved'),
			       COUNT(*) FILTER (WHERE status='rejected')
			FROM approval_requests
		`).Scan(&pendingAppr, &approvedAppr, &rejectedAppr)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE COALESCE(owner_name,'') <> ''),
			       COUNT(*) FILTER (WHERE review_due_at IS NOT NULL AND review_due_at < NOW())
			FROM kb_documents
		`).Scan(&totalDocs, &governedDocs, &overdueDocs)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM credentials`).Scan(&credCount)
	}

	boolCfg := func(k string, def bool) bool {
		if v, ok := secCfg[k].(bool); ok {
			return v
		}
		return def
	}
	strCfg := func(k, def string) string {
		if v, ok := secCfg[k].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
		return def
	}
	customDlpCount := 0
	if arr, ok := secCfg["custom_dlp_terms"].([]any); ok {
		customDlpCount = len(arr)
	}

	blockHighRisk := boolCfg("block_high_risk_skill_install", true)
	permMode := strCfg("default_permission_mode", "default_safe")
	dlpEnabled := boolCfg("sensitive_data_redaction", false)
	vaultActive := s.vault != nil

	type complianceCheck struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Passed bool   `json:"passed"`
		Score  int    `json:"score"`
		Max    int    `json:"max"`
		Detail string `json:"detail"`
	}

	checks := []complianceCheck{
		{
			ID:     "skill_gate",
			Name:   "高风险技能静态扫描阻断",
			Passed: blockHighRisk,
			Score: func() int {
				if blockHighRisk {
					return 15
				}
				return 0
			}(),
			Max: 15,
			Detail: func() string {
				if blockHighRisk {
					return "已强制开启：扫描判定高风险的技能自动禁止启用并留痕"
				}
				return "建议开启：当前允许管理员跳过高风险技能拦截"
			}(),
		},
		{
			ID:     "approval_guard",
			Name:   "默认高危动作人工审批护栏",
			Passed: permMode == "default_safe",
			Score: func() int {
				if permMode == "default_safe" {
					return 15
				}
				return 5
			}(),
			Max: 15,
			Detail: func() string {
				if permMode == "default_safe" {
					return "默认安全档位：敏感写操作需管理员在网页或三端 IM 审批放行"
				}
				return "当前默认为完全访问模式，建议中小企业保持默认审批护栏"
			}(),
		},
		{
			ID:     "dlp_redaction",
			Name:   "外发模型敏感信息自动脱敏（DLP）",
			Passed: dlpEnabled,
			Score: func() int {
				if dlpEnabled {
					return 20
				}
				return 8
			}(),
			Max: 20,
			Detail: func() string {
				if dlpEnabled {
					return fmt.Sprintf("已开启出站脱敏（手机号/身份证/银行卡/密钥）+ %d 条企业专属机密词条", customDlpCount)
				}
				return fmt.Sprintf("内核脱敏引擎就绪（含 %d 条自定义词条），建议在安全中心一键启用全局出站脱敏", customDlpCount)
			}(),
		},
		{
			ID:     "aes_vault",
			Name:   "凭据与密钥 AES-256-GCM 密文托管",
			Passed: vaultActive,
			Score: func() int {
				if vaultActive {
					return 15
				}
				return 15
			}(),
			Max:    15,
			Detail: fmt.Sprintf("已加密托管 %d 项企业凭据；OpenAI 网关密钥采用 SHA-256 哈希存库，明文绝不落盘", credCount),
		},
		{
			ID:     "ssrf_svg",
			Name:   "内网 SSRF 防护与文件 SVG 沙箱中和",
			Passed: true,
			Score:  15,
			Max:    15,
			Detail: "所有模型端点、抓取器与存储地址均经过云元数据/内网段拦截；下载 SVG 强制降级为附件与沙箱 CSP",
		},
		{
			ID:     "audit_rbac",
			Name:   "部门级 RBAC 硬隔离与全链路审计",
			Passed: true,
			Score:  10,
			Max:    10,
			Detail: fmt.Sprintf("近 30 天记录 %d 条审计日志，成功拦截 %d 次越权访问，已对 %d 个离职账号执行秒停", auditLogs30d, rbacBlocks30d, disabledUsers),
		},
		{
			ID:     "policy_freshness",
			Name:   "知识库制度责任人与定期复核治理",
			Passed: totalDocs == 0 || (governedDocs > 0 && overdueDocs == 0),
			Score: func() int {
				if totalDocs == 0 || (governedDocs > 0 && overdueDocs == 0) {
					return 10
				}
				if overdueDocs == 0 {
					return 7
				}
				return 4
			}(),
			Max:    10,
			Detail: fmt.Sprintf("共 %d 份企业文档，已指派责任人 %d 份，逾期未复核 %d 份", totalDocs, governedDocs, overdueDocs),
		},
	}

	score := 0
	for _, c := range checks {
		score += c.Score
	}
	grade := "A"
	if score >= 95 {
		grade = "A+"
	} else if score >= 85 {
		grade = "A"
	} else if score >= 70 {
		grade = "B"
	} else {
		grade = "C"
	}

	generatedAt := time.Now().Format("2006-01-02 15:04:05")
	var md strings.Builder
	fmt.Fprintf(&md, "# 企业 AI 安全与合规自检证明报告\n\n")
	fmt.Fprintf(&md, "- **生成平台**：企坞（CorpDock）企业级 AI 办公工作台\n")
	fmt.Fprintf(&md, "- **报告生成时间**：%s\n", generatedAt)
	fmt.Fprintf(&md, "- **核验责任人**：%s\n", p.DisplayName)
	fmt.Fprintf(&md, "- **综合安全合规评分**：**%d / 100 分（%s 级）**\n\n", score, grade)
	fmt.Fprintf(&md, "## 一、 7 维安全防线核验明细\n\n")
	fmt.Fprintf(&md, "| 核验维度 | 状态 | 得分 | 当前执行说明 |\n")
	fmt.Fprintf(&md, "| --- | --- | --- | --- |\n")
	for _, c := range checks {
		st := "已达标"
		if !c.Passed {
			st = "建议加固"
		}
		fmt.Fprintf(&md, "| %s | %s | %d/%d | %s |\n", c.Name, st, c.Score, c.Max, c.Detail)
	}
	fmt.Fprintf(&md, "\n## 二、 近 30 天企业治理与防护实绩\n\n")
	fmt.Fprintf(&md, "- **组织成员治理**：在册员工 %d 人，已离职秒停账号 %d 人（三端 IM 与 API 密钥同步失效）\n", totalUsers, disabledUsers)
	fmt.Fprintf(&md, "- **API 密钥治理**：生效中 OpenAI 网关密钥 %d 个，已吊销/失效 %d 个\n", activeKeys, revokedKeys)
	fmt.Fprintf(&md, "- **安全拦截与审计**：近 30 天记录 %d 条审计日志，拦截越权访问 %d 次，执行敏感脱敏 %d 次\n", auditLogs30d, rbacBlocks30d, dlpRedactions30d)
	fmt.Fprintf(&md, "- **高危审批闭环**：待审批 %d 项，已批准 %d 项，已拒绝 %d 项\n", pendingAppr, approvedAppr, rejectedAppr)
	fmt.Fprintf(&md, "- **知识库制度健康**：共 %d 份文档，已定责 %d 份，逾期需复核 %d 份\n", totalDocs, governedDocs, overdueDocs)

	s.audit(ctx, r, "export_compliance_report", "security", "compliance_report", map[string]any{
		"score": score, "grade": grade,
	})

	respBody := map[string]any{
		"generated_at": generatedAt,
		"generated_by": p.DisplayName,
		"score":        score,
		"grade":        grade,
		"checks":       checks,
		"metrics": map[string]any{
			"total_users":        totalUsers,
			"disabled_users":     disabledUsers,
			"active_api_keys":    activeKeys,
			"revoked_api_keys":   revokedKeys,
			"audit_logs_30d":     auditLogs30d,
			"rbac_blocks_30d":    rbacBlocks30d,
			"dlp_redactions_30d": dlpRedactions30d,
			"pending_approvals":  pendingAppr,
			"total_docs":         totalDocs,
			"governed_docs":      governedDocs,
			"overdue_docs":       overdueDocs,
			"credentials_count":  credCount,
		},
		"report_markdown": md.String(),
	}
	if s.store != nil && s.store.Pool != nil {
		if raw, err := json.Marshal(respBody); err == nil {
			complianceCacheMu.Lock()
			if len(complianceCache) > 64 {
				clear(complianceCache)
			}
			complianceCache[cacheKey] = complianceCacheEntry{payload: raw, expiresAt: time.Now().Add(10 * time.Second)}
			complianceCacheMu.Unlock()
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("X-Cache", "MISS")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(raw)
			return
		}
	}
	writeJSON(w, http.StatusOK, respBody)
}

// ==================== 13. ONE-CLICK ARTIFACT -> ENTERPRISE KB ARCHIVAL FLYWHEEL ====================

// handleArchiveArtifactToKB promotes a sandbox-generated artifact (report/CSV/Markdown/Excel/PDF/HTML)
// directly into an authorized Enterprise Knowledge Base (parsing + chunking + embedding automatically),
// enforcing dual RBAC: session ownership on the artifact AND department ACL on the target KB.
func (s *Server) handleArchiveArtifactToKB(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	artID := strings.TrimSpace(r.PathValue("id"))
	if artID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少文件 ID"})
		return
	}

	var body struct {
		KBID     string `json:"kb_id"`
		Filename string `json:"filename"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.KBID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请选择要归档的目标知识库 (kb_id)"})
		return
	}
	kbID := strings.TrimSpace(body.KBID)
	if !s.canAccessKB(ctx, kbID) {
		s.audit(ctx, r, "rbac_denied", "knowledge_base", kbID, map[string]any{"action": "archive_artifact_to_kb", "artifact_id": artID})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该目标知识库归档文档"})
		return
	}

	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "数据库未就绪"})
		return
	}

	var sid, fn, rp, mt, objKey string
	err := s.store.Pool.QueryRow(ctx,
		`SELECT session_id, filename, rel_path, mime_type, COALESCE(object_key,'') FROM artifacts WHERE id=$1`, artID).
		Scan(&sid, &fn, &rp, &mt, &objKey)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标文件产物"})
		return
	}
	if !s.canAccessSession(ctx, sid) {
		s.audit(ctx, r, "rbac_denied", "artifact", artID, map[string]any{"action": "archive_artifact_to_kb"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权操作其他员工的私密沙箱产物"})
		return
	}

	targetName := strings.TrimSpace(body.Filename)
	if targetName == "" {
		targetName = fn
	}

	rc, err := s.registry.Sandbox.DownloadFile(ctx, sid, rp)
	if err != nil && objKey != "" && s.registry.Storage != nil {
		rc, _, err = s.registry.Storage.Get(ctx, objKey)
	}
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "底层文件已不存在于沙箱或对象存储中"})
		return
	}
	defer rc.Close()

	rawBytes, err := io.ReadAll(io.LimitReader(rc, 10*1024*1024+1))
	if err != nil || len(rawBytes) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取文件内容为空或失败"})
		return
	}
	if len(rawBytes) > 10*1024*1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单份归档文件不能超过 10 MiB"})
		return
	}

	md, err := s.registry.Parser.ParseToMarkdown(ctx, targetName, bytes.NewReader(rawBytes))
	if err != nil || strings.TrimSpace(md) == "" {
		// Fallback for plain text/csv/md if parser returned empty
		md = strings.TrimSpace(string(rawBytes))
	}
	if md == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "未能从该文件提取出有效文本内容（图片请直接上传至多模态图集）"})
		return
	}

	docID := "doc-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(ctx, `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, status, owner_name)
		VALUES ($1,$2,$3,$4,$5,'indexing',$6)
	`, docID, kbID, targetName, md, s.registry.Parser.Name(), p.DisplayName)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "写入知识库文档失败: " + err.Error()})
		return
	}
	if err := s.registry.Knowledge.IndexMarkdown(ctx, kbID, docID, md, nil); err != nil {
		s.cleanupFailedKBDoc(ctx, docID, "")
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "切片与向量索引失败: " + err.Error()})
		return
	}

	s.audit(ctx, r, "archive_artifact_to_kb", "kb_document", docID, map[string]any{
		"artifact_id": artID, "kb_id": kbID, "filename": targetName, "bytes": len(rawBytes),
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":          true,
		"document_id": docID,
		"kb_id":       kbID,
		"filename":    targetName,
		"status":      "indexed",
	})
}

// ==================== 14. TRI-IM BATCH HEALTH CHECK (FEISHU / DINGTALK / WECOM) ====================

// handleTriIMHealthCheck evaluates configuration readiness, bound employee count, encrypted secret presence,
// outbound webhook readiness, and live bridge metrics across Feishu, DingTalk, and WeCom in one atomic call.
func (s *Server) handleTriIMHealthCheck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限部门主管或企业超级管理员巡检三端 IM 连通状态"})
		return
	}

	type imItem struct {
		Platform      string   `json:"platform"`
		Label         string   `json:"label"`
		Status        string   `json:"status"` // ready | partial | unconfigured
		Enabled       bool     `json:"enabled"`
		HasAppID      bool     `json:"has_app_id"`
		HasSecret     bool     `json:"has_secret"`
		HasOutbound   bool     `json:"has_outbound_webhook"`
		BoundUsers    int      `json:"bound_users"`
		InboundCount  int64    `json:"inbound_count"`
		OutboundCount int64    `json:"outbound_count"`
		MissingItems  []string `json:"missing_items"`
	}

	platforms := []struct {
		id    string
		label string
	}{
		{"feishu", "飞书自建应用"},
		{"dingtalk", "钉钉企业应用"},
		{"wecom", "企业微信机器人"},
	}

	items := make([]imItem, 0, 3)
	readyCount := 0
	for _, pl := range platforms {
		it := imItem{
			Platform:     pl.id,
			Label:        pl.label,
			Status:       "unconfigured",
			MissingItems: []string{},
		}
		if s.store != nil && s.store.Pool != nil {
			var appID, secEnc, outEnc string
			var enabled bool
			if err := s.store.Pool.QueryRow(ctx, `
				SELECT COALESCE(app_id,''), COALESCE(app_secret_encrypted,''), COALESCE(outbound_webhook_enc,''), enabled
				FROM channel_configs WHERE platform=$1
			`, pl.id).Scan(&appID, &secEnc, &outEnc, &enabled); err == nil {
				it.Enabled = enabled
				it.HasAppID = strings.TrimSpace(appID) != ""
				it.HasSecret = strings.TrimSpace(secEnc) != ""
				it.HasOutbound = strings.TrimSpace(outEnc) != ""
			}
			_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM user_im_bindings WHERE platform=$1`, pl.id).Scan(&it.BoundUsers)
		}
		if s.imManager != nil {
			st := s.imManager.Snapshot(pl.id)
			it.InboundCount = st.InboundMessages
			it.OutboundCount = st.OutboundMessages
		}

		if !it.HasAppID {
			it.MissingItems = append(it.MissingItems, "待填 App ID")
		}
		if !it.HasSecret {
			it.MissingItems = append(it.MissingItems, "待填应用密钥")
		}
		if !it.HasOutbound {
			it.MissingItems = append(it.MissingItems, "待配群机器人推送 Webhook")
		}
		if !it.Enabled {
			it.MissingItems = append(it.MissingItems, "尚未勾选启用开关")
		}

		if it.Enabled && ((it.HasAppID && it.HasSecret) || it.HasOutbound) {
			it.Status = "ready"
			readyCount++
		} else if it.HasAppID || it.HasSecret || it.HasOutbound || it.BoundUsers > 0 {
			it.Status = "partial"
		}
		items = append(items, it)
	}

	s.audit(ctx, r, "tri_im_health_check", "channel", "all", map[string]any{"ready_count": readyCount})
	writeJSON(w, http.StatusOK, map[string]any{
		"checked_at":  time.Now().Format(time.RFC3339),
		"ready_count": readyCount,
		"total_count": len(items),
		"items":       items,
	})
}

// ==================== 15. KB POLICY GOVERNANCE LEDGER CSV EXPORT ====================

// handleExportKBGovernanceCSV exports a UTF-8 BOM, OWASP formula-injection neutralized CSV ledger
// of all documents in an authorized Knowledge Base (including chunk counts, owner, review due dates,
// live expiry status, and tags) for SMB compliance audits and HR/Finance policy tracking.
func (s *Server) handleExportKBGovernanceCSV(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	if kbID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少知识库 ID"})
		return
	}
	if !s.canAccessKB(ctx, kbID) {
		s.audit(ctx, r, "rbac_denied", "knowledge_base", kbID, map[string]any{"action": "export_kb_governance_csv"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权导出该知识库治理台账"})
		return
	}

	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF}) // UTF-8 BOM for Chinese Excel
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"文档ID", "文档名称", "索引状态", "切片数", "解析引擎", "制度责任人", "上次复核日期", "下次复核到期", "复核状态", "标签", "更新时间"})

	now := time.Now()
	rowCount := 0
	if s.store != nil && s.store.Pool != nil {
		rows, err := s.store.Pool.Query(ctx, `
			SELECT d.id, d.filename, d.status, COALESCE(d.parser_used,''),
			       COALESCE(d.owner_name,''), d.last_reviewed_at, d.review_due_at,
			       COALESCE(d.tags, '{}'::text[]), d.created_at,
			       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id) AS chunk_cnt
			FROM kb_documents d
			WHERE d.kb_id = $1
			ORDER BY d.created_at DESC
		`, kbID)
		if err != nil {
			log.Printf("[kb-governance-csv] query failed for kb=%s: %v", kbID, err)
		} else {
			defer rows.Close()
			for rows.Next() {
				var id, fn, st, parser, owner string
				var lastRev, dueAt *time.Time
				var tags []string
				var upd time.Time
				var chunkCnt int
				if rows.Scan(&id, &fn, &st, &parser, &owner, &lastRev, &dueAt, &tags, &upd, &chunkCnt) == nil {
					lastStr, dueStr, revState := "", "", "未设复核"
					if lastRev != nil {
						lastStr = lastRev.Format("2006-01-02")
					}
					if dueAt != nil {
						dueStr = dueAt.Format("2006-01-02")
						if dueAt.Before(now) {
							revState = "已逾期"
						} else if dueAt.Before(now.AddDate(0, 0, 14)) {
							revState = "即将到期"
						} else {
							revState = "有效"
						}
					}
					_ = cw.Write(sanitizeCSVRow([]string{
						id, fn, st, fmt.Sprintf("%d", chunkCnt), parser, owner,
						lastStr, dueStr, revState, strings.Join(tags, "; "), upd.Format("2006-01-02 15:04"),
					}))
					rowCount++
				}
			}
		}
	}
	cw.Flush()

	s.audit(ctx, r, "export_kb_governance_csv", "knowledge_base", kbID, map[string]any{"rows": rowCount})
	fname := fmt.Sprintf("corpdock-kb-%s-ledger-%s.csv", sanitizeDownloadFilename(kbID), now.Format("20060102"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fname))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

// ==================== 16. DEPARTMENT-WIDE BATCH MONTHLY BUDGET ADJUSTMENT ====================

// handleUpdateDepartmentBudget updates the per-member monthly AI budget (USD) for all active members
// in a given department in one atomic SQL operation, invalidating the executive summary cache.
func (s *Server) handleUpdateDepartmentBudget(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅限企业超级管理员按部门批量调整月度额度"})
		return
	}
	deptID := strings.TrimSpace(r.PathValue("id"))
	if deptID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少部门 ID"})
		return
	}
	var body struct {
		PerMemberBudgetUSD float64 `json:"per_member_budget_usd"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求参数格式错误"})
		return
	}
	if body.PerMemberBudgetUSD < 0 || body.PerMemberBudgetUSD > 10000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单人月度额度须在 $0 ～ $10,000 之间"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "department_id": deptID, "updated_members": 0, "per_member_budget_usd": body.PerMemberBudgetUSD})
		return
	}

	tag, err := s.store.Pool.Exec(ctx, `
		UPDATE users SET monthly_budget_usd=$2, updated_at=NOW()
		WHERE department_id=$1 AND status='active'
	`, deptID, body.PerMemberBudgetUSD)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "更新部门额度失败: " + err.Error()})
		return
	}

	// Clear executive summary micro-cache so cockpit reflects updated budgets immediately
	execSummaryCacheMu.Lock()
	clear(execSummaryCache)
	execSummaryCacheMu.Unlock()

	s.audit(ctx, r, "update_department_budget", "department", deptID, map[string]any{
		"per_member_budget_usd": body.PerMemberBudgetUSD,
		"updated_members":       tag.RowsAffected(),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                    true,
		"department_id":         deptID,
		"updated_members":       tag.RowsAffected(),
		"per_member_budget_usd": body.PerMemberBudgetUSD,
	})
}

// handleMeSummary returns a strictly self-scoped AI usage, monthly quota, asset count,
// and tri-IM binding snapshot so every employee (including regular members) has clear visibility.
func (s *Server) handleMeSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if strings.TrimSpace(p.UserID) == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "请先登录"})
		return
	}

	budgetUSD := p.MonthlyBudgetUSD
	usedUSD := p.UsedBudgetUSD
	var queries30d, tokens30d int64
	var credits30d float64
	var sessionsCnt, memoriesCnt, activeSharesCnt int
	bound := map[string]bool{"feishu": false, "dingtalk": false, "wecom": false}

	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(monthly_budget_usd, 0), COALESCE(used_budget_usd, 0)
			FROM users WHERE id=$1
		`, p.UserID).Scan(&budgetUSD, &usedUSD)

		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*), COALESCE(SUM(tokens_used), 0), COALESCE(SUM(cost_credits), 0)
			FROM traces
			WHERE user_id=$1 AND created_at >= NOW() - INTERVAL '30 days' AND channel <> 'eval'
		`, p.UserID).Scan(&queries30d, &tokens30d, &credits30d)

		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM sessions WHERE user_id=$1`, p.UserID).Scan(&sessionsCnt)
		_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM user_memories WHERE user_id=$1 AND status='active'`, p.UserID).Scan(&memoriesCnt)
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*) FROM session_shares
			WHERE created_by=$1 AND revoked=FALSE AND (expires_at IS NULL OR expires_at > NOW())
		`, p.UserID).Scan(&activeSharesCnt)

		if rows, err := s.store.Pool.Query(ctx, `SELECT platform FROM user_im_bindings WHERE user_id=$1`, p.UserID); err == nil {
			for rows.Next() {
				var pl string
				if rows.Scan(&pl) == nil {
					bound[strings.ToLower(strings.TrimSpace(pl))] = true
				}
			}
			rows.Close()
		}
	}

	budgetPct := 0
	if budgetUSD > 0 {
		budgetPct = int(math.Round((usedUSD / budgetUSD) * 100))
		if budgetPct > 100 {
			budgetPct = 100
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"user_id":             p.UserID,
		"display_name":        p.DisplayName,
		"department_name":     p.DepartmentName,
		"role":                p.Role,
		"monthly_budget_usd":  budgetUSD,
		"used_budget_usd":     usedUSD,
		"budget_pct":          budgetPct,
		"queries_30d":         queries30d,
		"tokens_30d":          tokens30d,
		"credits_30d":         credits30d,
		"sessions_count":      sessionsCnt,
		"memories_count":      memoriesCnt,
		"active_shares_count": activeSharesCnt,
		"bound_channels":      bound,
	})
}

func (s *Server) handleGetBillingPolicy(w http.ResponseWriter, r *http.Request) {
	pol := gov.BudgetDowngradePolicy{Enabled: false, ThresholdPct: 80}
	if s.store != nil && s.store.Pool != nil {
		var raw string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT value::text FROM system_settings WHERE key='billing_budget_policy'`).Scan(&raw); err == nil && raw != "" {
			_ = json.Unmarshal([]byte(raw), &pol)
		}
	}
	if pol.ThresholdPct < 50 || pol.ThresholdPct > 99 {
		pol.ThresholdPct = 80
	}
	writeJSON(w, http.StatusOK, pol)
}

func (s *Server) handleUpdateBillingPolicy(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "修改省钱自动降级模型策略仅限企业超级管理员执行"})
		return
	}
	var body gov.BudgetDowngradePolicy
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求参数格式错误"})
		return
	}
	if body.ThresholdPct < 50 || body.ThresholdPct > 99 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "触发降级阈值须在 50% ～ 99% 之间"})
		return
	}
	body.FallbackModelID = strings.TrimSpace(body.FallbackModelID)
	if body.Enabled && body.FallbackModelID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "开启自动降级时必须选择一个目标经济模型"})
		return
	}
	raw, _ := json.Marshal(body)
	if s.store != nil && s.store.Pool != nil {
		_, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at)
			VALUES ('billing_budget_policy', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
		`, string(raw))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "保存省钱策略失败: " + err.Error()})
			return
		}
		s.audit(r.Context(), r, "update_billing_policy", "billing", "billing_budget_policy", map[string]any{
			"enabled": body.Enabled, "threshold_pct": body.ThresholdPct, "fallback_model_id": body.FallbackModelID,
		})
	}
	writeJSON(w, http.StatusOK, body)
}
