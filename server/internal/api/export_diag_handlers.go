package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"time"
)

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
	kw := strings.TrimSpace(r.URL.Query().Get("q"))
	q := `
		SELECT id, actor_user_id, actor_name, channel, action, resource_type, resource_id, detail::text, ip_addr, created_at
		FROM audit_logs
	`
	var args []any
	if kw != "" {
		q += ` WHERE actor_name ILIKE '%' || $1 || '%' OR action ILIKE '%' || $1 || '%' OR resource_id ILIKE '%' || $1 || '%' OR detail::text ILIKE '%' || $1 || '%'`
		args = append(args, kw)
	}
	q += ` ORDER BY created_at DESC LIMIT 2000`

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
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-audit-%s.json\"", time.Now().Format("20060102")))
		writeJSON(w, http.StatusOK, map[string]any{"exported_at": time.Now().UTC(), "count": len(list), "items": list})
		return
	}

	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF}) // UTF-8 BOM for Chinese Excel compatibility
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"审计ID", "时间", "操作人ID", "操作人", "渠道", "动作", "资源类型", "资源ID", "客户端IP", "详情JSON"})
	for _, it := range list {
		_ = cw.Write([]string{
			it.ID, it.CreatedAt.Format("2006-01-02 15:04:05"),
			it.ActorUserID, it.ActorName, it.Channel, it.Action,
			it.ResourceType, it.ResourceID, it.IPAddr, it.Detail,
		})
	}
	cw.Flush()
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
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, tx_type, trace_id, session_id, user_id, department_id, agent_id, model_id,
		       prompt_tokens, completion_tokens, cached_tokens, total_tokens,
		       cost_usd, credits_delta, balance_after, note, created_at
		FROM billing_ledger
		ORDER BY created_at DESC LIMIT 5000
	`)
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
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-billing-%s.json\"", time.Now().Format("20060102")))
		writeJSON(w, http.StatusOK, map[string]any{"exported_at": time.Now().UTC(), "count": len(list), "items": list})
		return
	}

	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"流水ID", "时间", "类型", "员工ID", "部门ID", "模型ID", "会话ID", "TraceID",
		"输入Token", "输出Token", "缓存命中Token", "总Token", "美元成本($)", "积分变动", "变动后余额", "备注",
	})
	for _, it := range list {
		_ = cw.Write([]string{
			it.ID, it.CreatedAt.Format("2006-01-02 15:04:05"), it.TxType,
			it.UserID, it.DepartmentID, it.ModelID, it.SessionID, it.TraceID,
			fmt.Sprintf("%d", it.PromptTokens), fmt.Sprintf("%d", it.CompletionTokens),
			fmt.Sprintf("%d", it.CachedTokens), fmt.Sprintf("%d", it.TotalTokens),
			fmt.Sprintf("%.6f", it.CostUSD), fmt.Sprintf("%.4f", it.CreditsDelta),
			fmt.Sprintf("%.4f", it.BalanceAfter), it.Note,
		})
	}
	cw.Flush()
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-billing-%s.csv\"", time.Now().Format("20060102")))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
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

	type evRow struct {
		Seq       int             `json:"seq"`
		Type      string          `json:"type"`
		Content   string          `json:"content"`
		Metadata  json.RawMessage `json:"metadata"`
		CreatedAt time.Time       `json:"created_at"`
	}
	events := make([]evRow, 0)
	for rows.Next() {
		var it evRow
		if rows.Scan(&it.Seq, &it.Type, &it.Content, &it.Metadata, &it.CreatedAt) == nil {
			events = append(events, it)
		}
	}

	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "json" {
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s.json\"", sid))
		writeJSON(w, http.StatusOK, map[string]any{
			"session_id": sid, "title": title, "channel": channel, "owner_id": ownerID, "events": events,
		})
		return
	}

	var md strings.Builder
	fmt.Fprintf(&md, "# %s\n\n- **Session ID**: `%s`\n- **渠道**: `%s`\n- **导出时间**: %s\n\n",
		firstNonEmptyLocal(title, sid), sid, channel, time.Now().Format("2006-01-02 15:04:05"))
	for _, ev := range events {
		switch ev.Type {
		case "user":
			fmt.Fprintf(&md, "## 👤 员工提问 (%s)\n\n%s\n\n", ev.CreatedAt.Format("15:04:05"), ev.Content)
		case "tool_call":
			fmt.Fprintf(&md, "> 🔧 调用工具 `%s`\n\n", ev.Content)
		case "artifact":
			fmt.Fprintf(&md, "> 📎 生成交付产物：`%s`\n\n", ev.Content)
		case "message":
			fmt.Fprintf(&md, "## 🤖 智能体回复 (%s)\n\n%s\n\n", ev.CreatedAt.Format("15:04:05"), ev.Content)
		}
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s.md\"", sid))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(md.String()))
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

		for _, tbl := range []string{"users", "agents", "knowledge_bases", "kb_documents", "kb_chunks", "wiki_spaces", "wiki_pages", "sessions", "session_events", "traces", "artifacts", "audit_logs", "billing_ledger"} {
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

	writeJSON(w, http.StatusOK, map[string]any{
		"go_version":       runtime.Version(),
		"goroutines":       runtime.NumGoroutine(),
		"heap_alloc_mb":    float64(mem.HeapAlloc) / (1024 * 1024),
		"heap_sys_mb":      float64(mem.HeapSys) / (1024 * 1024),
		"gc_cycles":        mem.NumGC,
		"active_bg_runs":   s.runHub.ActiveCount(),
		"auth_mode":        firstNonEmptyLocal(s.cfg.AuthMode, "optional"),
		"postgres":         dbStats,
		"checked_at":       time.Now().UTC(),
	})
}
