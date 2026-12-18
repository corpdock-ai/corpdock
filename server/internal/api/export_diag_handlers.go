package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
)

// sanitizeCSVCell neutralizes OWASP CSV/Excel Formula Injection (DDE/macro triggers starting with
// =, +, -, @, tab, or carriage return) while preserving pure negative decimal numbers (e.g. -0.1560)
// so financial ledgers remain cleanly numeric in spreadsheets.
func sanitizeCSVCell(s string) string {
	if s == "" {
		return s
	}
	trimmed := strings.TrimLeft(s, " ")
	if trimmed == "" {
		return s
	}
	first := trimmed[0]
	switch first {
	case '=', '+', '@', '\t', '\r':
		return "'" + s
	case '-':
		if isPureSignedDecimal(trimmed) {
			return s
		}
		return "'" + s
	}
	return s
}

func isPureSignedDecimal(s string) bool {
	if len(s) < 2 || s[0] != '-' {
		return false
	}
	dotSeen := false
	digits := 0
	for i := 1; i < len(s); i++ {
		c := s[i]
		if c >= '0' && c <= '9' {
			digits++
		} else if c == '.' && !dotSeen {
			dotSeen = true
		} else {
			return false
		}
	}
	return digits > 0
}

func sanitizeCSVRow(cols []string) []string {
	out := make([]string, len(cols))
	for i, c := range cols {
		out[i] = sanitizeCSVCell(c)
	}
	return out
}

// ==================== ENTERPRISE EXPORTS (AUDIT CSV/JSON, BILLING CSV/JSON, SESSION MD/JSON) ====================

func (s *Server) handleExportAuditLogs(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可导出企业审计日志"})
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "csv"
	}
	whereSQL, args := buildAuditQueryFilters(r, p)
	q := `
		SELECT id, actor_user_id, actor_name, channel, action, resource_type, resource_id, detail::text, ip_addr, created_at
		FROM audit_logs` + whereSQL + ` ORDER BY created_at DESC LIMIT 2000`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type rowItem struct {
		ID           string    `json:"id"`
		ActorUserID  string    `json:"actor_user_id"`
		ActorName    string    `json:"actor_name"`
		Channel      string    `json:"channel"`
		Action       string    `json:"action"`
		ResourceType string    `json:"resource_type"`
		ResourceID   string    `json:"resource_id"`
		Detail       string    `json:"detail"`
		IPAddr       string    `json:"ip_addr"`
		CreatedAt    time.Time `json:"created_at"`
	}
	list := make([]rowItem, 0)
	for rows.Next() {
		var it rowItem
		if rows.Scan(&it.ID, &it.ActorUserID, &it.ActorName, &it.Channel, &it.Action, &it.ResourceType, &it.ResourceID, &it.Detail, &it.IPAddr, &it.CreatedAt) == nil {
			list = append(list, it)
		}
	}
	s.audit(r.Context(), r, "export_audit_logs", "audit", format, map[string]any{"rows": len(list)})

	if format == "json" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-audit-%s.json\"", time.Now().Format("20060102")))
		writeJSON(w, http.StatusOK, map[string]any{"exported_at": time.Now().UTC(), "count": len(list), "items": list})
		return
	}

	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF}) // UTF-8 BOM for Chinese Excel compatibility
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"审计ID", "时间", "操作人ID", "操作人", "渠道", "动作", "资源类型", "资源ID", "客户端IP", "详情JSON"})
	for _, it := range list {
		_ = cw.Write(sanitizeCSVRow([]string{
			it.ID, it.CreatedAt.Format("2006-01-02 15:04:05"),
			it.ActorUserID, it.ActorName, it.Channel, it.Action,
			it.ResourceType, it.ResourceID, it.IPAddr, it.Detail,
		}))
	}
	cw.Flush()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-audit-%s.csv\"", time.Now().Format("20060102")))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) handleExportBillingLedger(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可导出财务计费对账流水"})
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "csv"
	}
	var ledgerQuery string
	var ledgerArgs []any
	if p.IsSuperAdmin() {
		ledgerQuery = `
			SELECT id, tx_type, trace_id, session_id, user_id, department_id, agent_id, model_id,
			       prompt_tokens, completion_tokens, cached_tokens, total_tokens,
			       cost_usd, credits_delta, balance_after, note, created_at
			FROM billing_ledger
			ORDER BY created_at DESC LIMIT 5000
		`
	} else {
		ledgerQuery = `
			SELECT id, tx_type, trace_id, session_id, user_id, department_id, agent_id, model_id,
			       prompt_tokens, completion_tokens, cached_tokens, total_tokens,
			       cost_usd, credits_delta, balance_after, note, created_at
			FROM billing_ledger
			WHERE department_id = $1
			ORDER BY created_at DESC LIMIT 5000
		`
		ledgerArgs = []any{p.DepartmentID}
	}
	rows, err := s.store.Pool.Query(r.Context(), ledgerQuery, ledgerArgs...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type ledRow struct {
		ID               string    `json:"id"`
		TxType           string    `json:"tx_type"`
		TraceID          string    `json:"trace_id"`
		SessionID        string    `json:"session_id"`
		UserID           string    `json:"user_id"`
		DepartmentID     string    `json:"department_id"`
		AgentID          string    `json:"agent_id"`
		ModelID          string    `json:"model_id"`
		PromptTokens     int       `json:"prompt_tokens"`
		CompletionTokens int       `json:"completion_tokens"`
		CachedTokens     int       `json:"cached_tokens"`
		TotalTokens      int       `json:"total_tokens"`
		CostUSD          float64   `json:"cost_usd"`
		CreditsDelta     float64   `json:"credits_delta"`
		BalanceAfter     float64   `json:"balance_after"`
		Note             string    `json:"note"`
		CreatedAt        time.Time `json:"created_at"`
	}
	list := make([]ledRow, 0)
	for rows.Next() {
		var it ledRow
		if rows.Scan(&it.ID, &it.TxType, &it.TraceID, &it.SessionID, &it.UserID, &it.DepartmentID, &it.AgentID, &it.ModelID,
			&it.PromptTokens, &it.CompletionTokens, &it.CachedTokens, &it.TotalTokens,
			&it.CostUSD, &it.CreditsDelta, &it.BalanceAfter, &it.Note, &it.CreatedAt) == nil {
			list = append(list, it)
		}
	}
	s.audit(r.Context(), r, "export_billing_ledger", "billing", format, map[string]any{"rows": len(list)})

	if format == "json" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-billing-%s.json\"", time.Now().Format("20060102")))
		writeJSON(w, http.StatusOK, map[string]any{"exported_at": time.Now().UTC(), "count": len(list), "items": list})
		return
	}

	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"流水ID", "时间", "类型", "员工ID", "部门ID", "模型ID", "会话ID", "TraceID",
		"输入Token", "输出Token", "缓存命中Token", "总Token", "积分变动", "变动后余额(积分)", "备注",
	})
	for _, it := range list {
		_ = cw.Write(sanitizeCSVRow([]string{
			it.ID, it.CreatedAt.Format("2006-01-02 15:04:05"), it.TxType,
			it.UserID, it.DepartmentID, it.ModelID, it.SessionID, it.TraceID,
			fmt.Sprintf("%d", it.PromptTokens), fmt.Sprintf("%d", it.CompletionTokens),
			fmt.Sprintf("%d", it.CachedTokens), fmt.Sprintf("%d", it.TotalTokens),
			fmt.Sprintf("%.4f", it.CreditsDelta),
			fmt.Sprintf("%.4f", it.BalanceAfter), it.Note,
		}))
	}
	cw.Flush()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-billing-%s.csv\"", time.Now().Format("20060102")))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

type sessionExportEvent struct {
	Seq       int             `json:"seq"`
	Type      string          `json:"type"`
	Content   string          `json:"content"`
	Metadata  json.RawMessage `json:"metadata"`
	CreatedAt time.Time       `json:"created_at"`
}

func formatSessionExportMarkdown(sid, title, channel, ownerID string, events []sessionExportEvent, redactDLP bool, exportedAt time.Time) string {
	displayTitle := firstNonEmptyLocal(title, sid)
	safeTitle := strings.ReplaceAll(strings.ReplaceAll(displayTitle, "\"", "'"), "\n", " ")
	msgCount := 0
	for _, ev := range events {
		if ev.Type == "user" || ev.Type == "message" {
			msgCount++
		}
	}
	var md strings.Builder
	fmt.Fprintf(&md, "---\nsession_id: %q\ntitle: %q\nchannel: %q\nowner_id: %q\nmessage_count: %d\ndlp_redacted: %t\nexported_at: %q\n---\n\n",
		sid, safeTitle, channel, ownerID, msgCount, redactDLP, exportedAt.Format(time.RFC3339))
	fmt.Fprintf(&md, "# %s\n\n- **Session ID**: `%s`\n- **渠道**: `%s`\n- **消息轮次**: %d\n- **导出时间**: %s\n\n",
		displayTitle, sid, channel, msgCount, exportedAt.Format("2006-01-02 15:04:05"))
	for _, ev := range events {
		content := ev.Content
		if redactDLP && (ev.Type == "user" || ev.Type == "message" || ev.Type == "compaction") {
			content, _ = gov.RedactSensitiveText(content)
		}
		switch ev.Type {
		case "user":
			fmt.Fprintf(&md, "## 👤 员工提问 (%s)\n\n%s\n\n", ev.CreatedAt.Format("15:04:05"), content)
		case "tool_call":
			fmt.Fprintf(&md, "> 🔧 调用工具 `%s`\n\n", ev.Content)
		case "approval_required":
			fmt.Fprintf(&md, "> 🛡️ **人工确认门控 (HITL)** (%s)：%s\n\n", ev.CreatedAt.Format("15:04:05"), strings.TrimSpace(content))
		case "compaction":
			fmt.Fprintf(&md, "### 📦 上下文压缩摘要 (%s)\n\n%s\n\n", ev.CreatedAt.Format("15:04:05"), strings.TrimSpace(content))
		case "artifact":
			fmt.Fprintf(&md, "> 📎 生成交付产物：`%s`\n\n", ev.Content)
		case "message":
			fmt.Fprintf(&md, "## 🤖 智能体回复 (%s)\n\n%s\n\n", ev.CreatedAt.Format("15:04:05"), content)
		}
	}
	return md.String()
}

func (s *Server) handleExportSession(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	var title, channel, ownerID string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(title,''), COALESCE(channel,'web'), COALESCE(user_id,'') FROM sessions WHERE id=$1`, sid).Scan(&title, &channel, &ownerID); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "session not found"})
		return
	}
	if !p.IsSuperAdmin() && ownerID != "" && ownerID != p.UserID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权导出其他员工的私密会话"})
		return
	}

	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT seq, event_type, content, metadata, created_at
		FROM session_events WHERE session_id=$1 ORDER BY seq ASC
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	events := make([]sessionExportEvent, 0)
	for rows.Next() {
		var it sessionExportEvent
		if rows.Scan(&it.Seq, &it.Type, &it.Content, &it.Metadata, &it.CreatedAt) == nil {
			events = append(events, it)
		}
	}

	// Enforce enterprise DLP redaction policy consistently on exported transcripts
	redactDLP := false
	var secRaw []byte
	if s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&secRaw) == nil && len(secRaw) > 0 {
		var secMap map[string]any
		if json.Unmarshal(secRaw, &secMap) == nil {
			if b, ok := secMap["sensitive_data_redaction"].(bool); ok {
				redactDLP = b
			}
		}
	}

	safeSID := sanitizeDownloadFilename(sid)
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "json" {
		if redactDLP {
			for i := range events {
				if events[i].Type == "user" || events[i].Type == "message" {
					events[i].Content, _ = gov.RedactSensitiveText(events[i].Content)
				}
			}
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s.json\"", safeSID))
		writeJSON(w, http.StatusOK, map[string]any{
			"session_id": sid, "title": title, "channel": channel, "owner_id": ownerID, "dlp_redacted": redactDLP, "events": events,
		})
		return
	}

	md := formatSessionExportMarkdown(sid, title, channel, ownerID, events, redactDLP, time.Now())
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s.md\"", safeSID))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(md))
}

// ==================== SYSTEM RUNTIME & POSTGRESQL 17 DIAGNOSTICS ====================

func (s *Server) handleSystemDiagnostics(w http.ResponseWriter, r *http.Request) {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	dbStats := map[string]any{}
	var indexCount int
	var hasHNSW bool
	var dbSizePretty string
	tableCounts := map[string]int{}

	if s.store != nil {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT pg_size_pretty(pg_database_size(current_database()))`).Scan(&dbSizePretty)
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public'`).Scan(&indexCount)
		var hnswCnt int
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%USING hnsw%'`).Scan(&hnswCnt)
		hasHNSW = hnswCnt > 0

		for _, tbl := range []string{"users", "agents", "knowledge_bases", "kb_documents", "kb_chunks", "wiki_spaces", "wiki_pages", "sessions", "session_events", "traces", "artifacts", "audit_logs", "billing_ledger", "api_keys", "eval_suites", "sql_datasources", "session_shares", "approval_requests"} {
			var c int
			if s.store.Pool.QueryRow(r.Context(), "SELECT COUNT(*) FROM "+tbl).Scan(&c) == nil {
				tableCounts[tbl] = c
			}
		}
		poolStat := s.store.Pool.Stat()
		dbStats = map[string]any{
			"database_size":   dbSizePretty,
			"total_indexes":   indexCount,
			"hnsw_vector_idx": hasHNSW,
			"pool_total":      poolStat.TotalConns(),
			"pool_idle":       poolStat.IdleConns(),
			"pool_acquired":   poolStat.AcquiredConns(),
			"table_counts":    tableCounts,
		}
	}

	// Production Readiness & Security Posture Scorecard (v0.1.28)
	readiness := make([]map[string]any, 0, 6)
	addCheck := func(id, label string, ok bool, detail string) {
		st := "warn"
		if ok {
			st = "pass"
		}
		readiness = append(readiness, map[string]any{
			"id": id, "label": label, "status": st, "detail": detail,
		})
	}
	addCheck("pg17_hnsw", "PostgreSQL 17 索引与 HNSW 向量加速", indexCount >= 80 && hasHNSW,
		fmt.Sprintf("%d 个活跃索引 · HNSW=%v · 库体积 %s", indexCount, hasHNSW, dbSizePretty))

	storageOK := s.registry != nil && s.registry.Storage != nil && s.registry.Storage.HealthCheck(r.Context()) == nil
	storageName := "unknown"
	if s.registry != nil && s.registry.Storage != nil {
		storageName = s.registry.Storage.Name()
	}
	addCheck("object_storage", "对象存储（RustFS / S3 / OSS）连通性", storageOK, storageName)

	customKey := s.cfg.MasterKey != "" && !strings.Contains(strings.ToLower(s.cfg.MasterKey), "dev") && len(s.cfg.MasterKey) >= 24
	keyDetail := "已配置自定义高强度主密钥（AES-256-GCM & HS256 JWT）"
	if !customKey {
		keyDetail = "当前为默认开发密钥，公网部署前请通过 CORPDOCK_MASTER_KEY 设置 32 位随机密钥"
	}
	addCheck("master_key", "主加密密钥强度（CORPDOCK_MASTER_KEY）", customKey, keyDetail)

	var adminWithPw, totalAdmins, imOutCnt int
	if s.store != nil {
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*), COUNT(*) FILTER (WHERE COALESCE(password_hash,'') <> '') FROM users WHERE role='super_admin'`).Scan(&totalAdmins, &adminWithPw)
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM channel_configs WHERE COALESCE(outbound_webhook_enc,'') <> ''`).Scan(&imOutCnt)
	}
	authStrict := strings.EqualFold(s.cfg.AuthMode, "jwt") || strings.EqualFold(s.cfg.AuthMode, "required")
	authDetail := fmt.Sprintf("auth_mode=%s · 超管设密 %d/%d", firstNonEmptyLocal(s.cfg.AuthMode, "hybrid"), adminWithPw, totalAdmins)
	if !authStrict || adminWithPw == 0 {
		authDetail += "（对外发布前建议为超管设密并启用 CORPDOCK_AUTH_MODE=required）"
	}
	addCheck("auth_posture", "身份鉴权与超管密码策略", authStrict && adminWithPw > 0, authDetail)

	addCheck("eval_gate", "企业回归评测质量门禁", tableCounts["eval_suites"] > 0,
		fmt.Sprintf("已配置 %d 套回归评测集 · %d 个只读数据源 · %d 个 API Key", tableCounts["eval_suites"], tableCounts["sql_datasources"], tableCounts["api_keys"]))

	imDetail := fmt.Sprintf("已配置 %d 个三端群机器人主动推送 Webhook（自动化/高危审批/预算告警）", imOutCnt)
	if imOutCnt == 0 {
		imDetail = "尚未配置飞书/钉钉/企微群机器人 Webhook（可在「IM 与网页嵌入」按需接入）"
	}
	addCheck("im_outbound", "三端 IM 主动告警与审批推送", imOutCnt > 0, imDetail)

	passCnt := 0
	for _, c := range readiness {
		if c["status"] == "pass" {
			passCnt++
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"go_version":       runtime.Version(),
		"goroutines":       runtime.NumGoroutine(),
		"heap_alloc_mb":    float64(mem.HeapAlloc) / (1024 * 1024),
		"heap_sys_mb":      float64(mem.HeapSys) / (1024 * 1024),
		"gc_cycles":        mem.NumGC,
		"active_bg_runs":   s.runHub.ActiveCount(),
		"auth_mode":        firstNonEmptyLocal(s.cfg.AuthMode, "hybrid"),
		"postgres":         dbStats,
		"readiness_checks": readiness,
		"readiness_passed": passCnt,
		"readiness_total":  len(readiness),
		"checked_at":       time.Now().UTC(),
	})
}

// ==================== GLOBAL ⌘K LIVE ENTERPRISE SEARCH (RBAC-ENFORCED) ====================

func escapeLikeLiteral(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func (s *Server) handleGlobalSearch(w http.ResponseWriter, r *http.Request) {
	t0 := time.Now()
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeJSON(w, http.StatusOK, map[string]any{"query": "", "items": []any{}, "elapsed_ms": 0})
		return
	}
	qLike := escapeLikeLiteral(q)
	p := PrincipalFromContext(r.Context())
	ctx := r.Context()
	var buckets [7][]map[string]any
	var wg sync.WaitGroup
	wg.Add(7)

	// 1. Sessions (strict user isolation for non-admins; hide internal eval/benchmark runs)
	go func() {
		defer wg.Done()
		sessSQL := `
			SELECT DISTINCT s.id, COALESCE(s.title,''), COALESCE(s.agent_id,''), COALESCE(s.channel,'web'), s.updated_at
			FROM sessions s
			LEFT JOIN session_events e ON e.session_id = s.id
			WHERE COALESCE(s.channel,'web') NOT IN ('eval', 'benchmark')
			  AND (s.title ILIKE '%' || $1 || '%' ESCAPE '\' OR e.content ILIKE '%' || $1 || '%' ESCAPE '\')
		`
		sessArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			sessSQL += ` AND s.user_id = $2`
			sessArgs = append(sessArgs, p.UserID)
		}
		sessSQL += ` ORDER BY s.updated_at DESC LIMIT 6`
		if rows, err := s.store.Pool.Query(ctx, sessSQL, sessArgs...); err == nil {
			for rows.Next() {
				var id, title, aid, ch string
				var ts time.Time
				if rows.Scan(&id, &title, &aid, &ch, &ts) == nil {
					buckets[0] = append(buckets[0], map[string]any{
						"kind": "session", "group": "历史会话", "id": id,
						"label": firstNonEmptyLocal(title, id),
						"hint":  fmt.Sprintf("渠道 %s · %s", ch, ts.Format("01-02 15:04")),
						"meta":  map[string]any{"session_id": id, "agent_id": aid, "channel": ch},
					})
				}
			}
			rows.Close()
		}
	}()

	// 2. Knowledge Base Documents + Full-Text Chunk Passage Search (strict dept RBAC)
	go func() {
		defer wg.Done()
		seenDoc := map[string]bool{}
		docSQL := `
			SELECT d.id, d.kb_id, kb.name, d.filename, COALESCE(d.summary,'')
			FROM kb_documents d
			JOIN knowledge_bases kb ON kb.id = d.kb_id
			WHERE (
				d.filename ILIKE '%' || $1 || '%' ESCAPE '\'
				OR COALESCE(d.summary,'') ILIKE '%' || $1 || '%' ESCAPE '\'
				OR kb.name ILIKE '%' || $1 || '%' ESCAPE '\'
				OR COALESCE(d.owner_name,'') ILIKE '%' || $1 || '%' ESCAPE '\'
				OR EXISTS (SELECT 1 FROM unnest(COALESCE(d.tags,'{}')) t WHERE t ILIKE '%' || $1 || '%' ESCAPE '\')
			)
		`
		docArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			docSQL += ` AND kb.allowed_dept_ids && $2::text[]`
			docArgs = append(docArgs, p.DeptChain)
		}
		docSQL += ` ORDER BY d.created_at DESC LIMIT 6`
		if rows, err := s.store.Pool.Query(ctx, docSQL, docArgs...); err == nil {
			for rows.Next() {
				var did, kbid, kbname, fn, sum string
				if rows.Scan(&did, &kbid, &kbname, &fn, &sum) == nil {
					seenDoc[did] = true
					buckets[1] = append(buckets[1], map[string]any{
						"kind": "kb_doc", "group": "知识库文档", "id": did,
						"label": fn,
						"hint":  fmt.Sprintf("所属知识库：%s", kbname),
						"meta":  map[string]any{"doc_id": did, "kb_id": kbid, "kb_name": kbname},
					})
				}
			}
			rows.Close()
		}

		// Also search inside active kb_chunks.content (stripping markdown image URLs so hex hashes never false-match)
		if len(buckets[1]) < 8 {
			chunkSQL := `
				SELECT DISTINCT ON (d.id) d.id, d.kb_id, kb.name, d.filename, COALESCE(c.heading_path,''),
				       regexp_replace(c.content, '!\[[^\]]*\]\([^)]*\)', '', 'g') AS clean_content
				FROM kb_chunks c
				JOIN kb_documents d ON d.id = c.doc_id
				JOIN knowledge_bases kb ON kb.id = d.kb_id
				WHERE c.enabled = TRUE
				  AND regexp_replace(c.content, '!\[[^\]]*\]\([^)]*\)', '', 'g') ILIKE '%' || $1 || '%' ESCAPE '\'
			`
			chunkArgs := []any{qLike}
			if !p.IsSuperAdmin() {
				chunkSQL += ` AND kb.allowed_dept_ids && $2::text[]`
				chunkArgs = append(chunkArgs, p.DeptChain)
			}
			chunkSQL += ` ORDER BY d.id, c.chunk_index ASC LIMIT 8`
			if rows, err := s.store.Pool.Query(ctx, chunkSQL, chunkArgs...); err == nil {
				for rows.Next() {
					var did, kbid, kbname, fn, heading, content string
					if rows.Scan(&did, &kbid, &kbname, &fn, &heading, &content) == nil {
						if seenDoc[did] || len(buckets[1]) >= 8 {
							continue
						}
						seenDoc[did] = true
						snip := extractSearchSnippet(content, q, 56)
						hint := fmt.Sprintf("所属知识库：%s", kbname)
						if snip != "" {
							hint = fmt.Sprintf("%s · 「%s」", hint, snip)
						}
						buckets[1] = append(buckets[1], map[string]any{
							"kind": "kb_doc", "group": "知识库文档", "id": did,
							"label": fn,
							"hint":  hint,
							"meta":  map[string]any{"doc_id": did, "kb_id": kbid, "kb_name": kbname, "heading_path": heading, "snippet": snip},
						})
					}
				}
				rows.Close()
			}
		}
	}()

	// 3. Living Wiki Pages (strict dept RBAC)
	go func() {
		defer wg.Done()
		wikiSQL := `
			SELECT wp.id, wp.space_id, ws.name, wp.slug, wp.title, wp.revision
			FROM wiki_pages wp
			JOIN wiki_spaces ws ON ws.id = wp.space_id
			WHERE (wp.title ILIKE '%' || $1 || '%' ESCAPE '\' OR wp.content_md ILIKE '%' || $1 || '%' ESCAPE '\' OR wp.slug ILIKE '%' || $1 || '%' ESCAPE '\')
		`
		wikiArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			wikiSQL += ` AND ws.allowed_dept_ids && $2::text[]`
			wikiArgs = append(wikiArgs, p.DeptChain)
		}
		wikiSQL += ` ORDER BY wp.updated_at DESC LIMIT 6`
		if rows, err := s.store.Pool.Query(ctx, wikiSQL, wikiArgs...); err == nil {
			for rows.Next() {
				var pid, sid, sname, slug, title string
				var rev int
				if rows.Scan(&pid, &sid, &sname, &slug, &title, &rev) == nil {
					buckets[2] = append(buckets[2], map[string]any{
						"kind": "wiki_page", "group": "企业 Living Wiki", "id": pid,
						"label": title,
						"hint":  fmt.Sprintf("空间 %s · [[%s]] · v%d", sname, slug, rev),
						"meta":  map[string]any{"page_id": pid, "space_id": sid, "slug": slug},
					})
				}
			}
			rows.Close()
		}
	}()

	// 4. Agents
	go func() {
		defer wg.Done()
		agSQL := `SELECT id, name, COALESCE(description,''), version FROM agents WHERE (name ILIKE '%' || $1 || '%' ESCAPE '\' OR slug ILIKE '%' || $1 || '%' ESCAPE '\' OR description ILIKE '%' || $1 || '%' ESCAPE '\')`
		agArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			agSQL += ` AND enabled=TRUE AND (publish_scope='all' OR allowed_dept_ids && $2::text[])`
			agArgs = append(agArgs, p.DeptChain)
		}
		agSQL += ` LIMIT 4`
		if rows, err := s.store.Pool.Query(ctx, agSQL, agArgs...); err == nil {
			for rows.Next() {
				var id, name, desc, ver string
				if rows.Scan(&id, &name, &desc, &ver) == nil {
					buckets[3] = append(buckets[3], map[string]any{
						"kind": "agent", "group": "托管智能体", "id": id,
						"label": fmt.Sprintf("%s (%s)", name, ver),
						"hint":  firstNonEmptyLocal(desc, id),
						"meta":  map[string]any{"agent_id": id},
					})
				}
			}
			rows.Close()
		}
	}()

	// 5. Skills
	go func() {
		defer wg.Done()
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT id, slug, name, COALESCE(category,'通用'), COALESCE(description,'')
			FROM skills
			WHERE enabled=TRUE AND (name ILIKE '%' || $1 || '%' ESCAPE '\' OR slug ILIKE '%' || $1 || '%' ESCAPE '\' OR description ILIKE '%' || $1 || '%' ESCAPE '\')
			LIMIT 4
		`, qLike); err == nil {
			for rows.Next() {
				var id, slug, name, cat, desc string
				if rows.Scan(&id, &slug, &name, &cat, &desc) == nil {
					buckets[4] = append(buckets[4], map[string]any{
						"kind": "skill", "group": "企业技能 2.0", "id": id,
						"label": name,
						"hint":  fmt.Sprintf("%s · /%s · %s", cat, slug, desc),
						"meta":  map[string]any{"skill_id": id, "slug": slug},
					})
				}
			}
			rows.Close()
		}
	}()

	// 6. Artifacts
	go func() {
		defer wg.Done()
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT a.id, a.filename, a.session_id, a.mime_type
			FROM artifacts a
			LEFT JOIN sessions s ON s.id = a.session_id
			WHERE a.filename ILIKE '%' || $1 || '%' ESCAPE '\'
			  AND ($2::boolean OR COALESCE(s.user_id,'') = $3)
			ORDER BY a.created_at DESC LIMIT 4
		`, qLike, p.IsSuperAdmin(), p.UserID); err == nil {
			for rows.Next() {
				var id, fn, sid, mt string
				if rows.Scan(&id, &fn, &sid, &mt) == nil {
					buckets[5] = append(buckets[5], map[string]any{
						"kind": "artifact", "group": "沙箱产物", "id": id,
						"label": fn,
						"hint":  fmt.Sprintf("%s · 会话 %s", mt, sid),
						"meta":  map[string]any{"artifact_id": id, "session_id": sid},
					})
				}
			}
			rows.Close()
		}
	}()

	// 7. Team Prompt Presets (strict dept RBAC)
	go func() {
		defer wg.Done()
		prSQL := `
			SELECT id, title, COALESCE(category,'常用'), prompt, scope, COALESCE(department_id,'')
			FROM team_prompt_presets
			WHERE (title ILIKE '%' || $1 || '%' ESCAPE '\' OR prompt ILIKE '%' || $1 || '%' ESCAPE '\' OR COALESCE(category,'') ILIKE '%' || $1 || '%' ESCAPE '\')
		`
		prArgs := []any{qLike}
		if !p.IsSuperAdmin() {
			prSQL += ` AND (scope = 'all' OR department_id = ANY($2::text[]) OR created_by = $3)`
			prArgs = append(prArgs, p.DeptChain, p.UserID)
		}
		prSQL += ` ORDER BY usage_count DESC, updated_at DESC LIMIT 5`
		if rows, err := s.store.Pool.Query(ctx, prSQL, prArgs...); err == nil {
			for rows.Next() {
				var id, title, cat, prompt, scope, deptID string
				if rows.Scan(&id, &title, &cat, &prompt, &scope, &deptID) == nil {
					scopeLabel := "全员共享"
					if scope == "dept" {
						scopeLabel = "部门共享"
					}
					buckets[6] = append(buckets[6], map[string]any{
						"kind": "prompt_preset", "group": "团队模板库", "id": id,
						"label": title,
						"hint":  fmt.Sprintf("%s · %s", scopeLabel, cat),
						"meta":  map[string]any{"preset_id": id, "prompt": prompt, "category": cat, "department_id": deptID},
					})
				}
			}
			rows.Close()
		}
	}()

	wg.Wait()
	items := make([]map[string]any, 0, 28)
	for i := range buckets {
		items = append(items, buckets[i]...)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"query":         q,
		"count":         len(items),
		"total_buckets": len(buckets),
		"items":         items,
		"elapsed_ms":    time.Since(t0).Milliseconds(),
	})
}

// extractSearchSnippet extracts a clean, single-line context window centered around the first
// case-insensitive match of query inside content for instant ⌘K passage preview.
func extractSearchSnippet(content, query string, maxRunes int) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(content)), " ")
	if clean == "" {
		return ""
	}
	if maxRunes <= 12 {
		maxRunes = 56
	}
	runes := []rune(clean)
	if len(runes) <= maxRunes {
		return clean
	}
	lowRunes := []rune(strings.ToLower(clean))
	qRunes := []rune(strings.ToLower(strings.TrimSpace(query)))
	matchIdx := -1
	if len(qRunes) > 0 && len(qRunes) <= len(lowRunes) {
		for i := 0; i <= len(lowRunes)-len(qRunes); i++ {
			ok := true
			for j := range qRunes {
				if lowRunes[i+j] != qRunes[j] {
					ok = false
					break
				}
			}
			if ok {
				matchIdx = i
				break
			}
		}
	}
	start := 0
	if matchIdx > 12 {
		start = matchIdx - 12
	}
	end := start + maxRunes
	if end > len(runes) {
		end = len(runes)
		start = end - maxRunes
		if start < 0 {
			start = 0
		}
	}
	prefix := ""
	suffix := ""
	if start > 0 {
		prefix = "…"
	}
	if end < len(runes) {
		suffix = "…"
	}
	return prefix + string(runes[start:end]) + suffix
}
