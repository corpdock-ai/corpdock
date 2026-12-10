package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

func validateDataSourceDSN(rawDSN string, isSuperAdmin bool) error {
	trimmed := strings.TrimSpace(rawDSN)
	if trimmed == "" {
		return fmt.Errorf("DSN 不能为空")
	}
	host := ""
	if u, err := url.Parse(trimmed); err == nil && u.Hostname() != "" {
		host = strings.TrimRight(strings.ToLower(strings.TrimSpace(u.Hostname())), ".")
	} else {
		// Keyword/value Postgres DSN (e.g. "host=postgres port=5432 ...")
		for _, tok := range strings.Fields(trimmed) {
			if strings.HasPrefix(strings.ToLower(tok), "host=") {
				host = strings.TrimRight(strings.ToLower(strings.Trim(tok[5:], "'\"")), ".")
				break
			}
		}
	}
	if host == "169.254.169.254" || host == "100.100.100.200" || host == "metadata.google.internal" || host == "metadata.azure.internal" {
		return fmt.Errorf("安全拦截：数据源 DSN 禁止指向云厂商元数据地址 %q", host)
	}
	if !isSuperAdmin && (host == "postgres" || host == "corpdock-postgres" || host == "rustfs" || host == "corpdock-rustfs") {
		return fmt.Errorf("安全拦截：仅企业超级管理员可连接平台内部数据库主机 %q，部门主管请连接外部业务数据库", host)
	}
	return nil
}

func (s *Server) canAccessDataSource(ctx context.Context, dsID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	var depts []string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(allowed_dept_ids,'{}') FROM sql_datasources WHERE id=$1`, dsID).Scan(&depts); err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	return true, canAccessSkillPrincipal(p, depts, nil)
}

func (s *Server) handleListDataSources(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	q := `
		SELECT id, name, driver, masked_dsn, description, allowed_dept_ids, allowed_tables,
		       max_rows, timeout_sec, enabled, last_status, last_tested_at, created_at
		FROM sql_datasources
	`
	var args []any
	if !p.IsSuperAdmin() {
		q += ` WHERE enabled = TRUE AND allowed_dept_ids && $1::text[]`
		args = append(args, p.DeptChain)
	}
	q += ` ORDER BY created_at DESC LIMIT 100`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, drv, masked, desc, lastSt string
		var depts, tables []string
		var maxRows, timeoutSec int
		var enabled bool
		var testedAt *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &name, &drv, &masked, &desc, &depts, &tables, &maxRows, &timeoutSec, &enabled, &lastSt, &testedAt, &createdAt) == nil {
			items = append(items, map[string]any{
				"id":               id,
				"name":             name,
				"driver":           drv,
				"masked_dsn":       masked,
				"description":      desc,
				"allowed_dept_ids": nonNilSlice(depts),
				"allowed_tables":   nonNilSlice(tables),
				"max_rows":         maxRows,
				"timeout_sec":      timeoutSec,
				"enabled":          enabled,
				"last_status":      lastSt,
				"last_tested_at":   testedAt,
				"created_at":       createdAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateDataSource(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可新增外部只读数据源"})
		return
	}
	var body struct {
		Name           string   `json:"name"`
		Driver         string   `json:"driver"`
		DSN            string   `json:"dsn"`
		Description    string   `json:"description"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
		AllowedTables  []string `json:"allowed_tables"`
		MaxRows        int      `json:"max_rows"`
		TimeoutSec     int      `json:"timeout_sec"`
		Enabled        *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	body.DSN = strings.TrimSpace(body.DSN)
	if body.Name == "" || body.DSN == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "数据源名称与连接字符串 DSN 均为必填"})
		return
	}
	drv := strings.ToLower(strings.TrimSpace(body.Driver))
	if drv == "" {
		drv = "postgres"
	}
	if drv != "postgres" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "当前仅支持 postgres 只读数据源（MySQL 驱动规划中）"})
		return
	}
	if err := validateDataSourceDSN(body.DSN, p.IsSuperAdmin()); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	encDSN, err := s.vault.Encrypt(body.DSN)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "加密 DSN 失败: " + err.Error()})
		return
	}
	masked := drivers.MaskDSN(body.DSN)
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	if body.MaxRows <= 0 || body.MaxRows > 200 {
		body.MaxRows = 100
	}
	if body.TimeoutSec <= 0 || body.TimeoutSec > 30 {
		body.TimeoutSec = 10
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	id := "ds-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO sql_datasources (
			id, name, driver, encrypted_dsn, masked_dsn, description,
			allowed_dept_ids, allowed_tables, max_rows, timeout_sec, enabled
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
	`, id, body.Name, drv, encDSN, masked, strings.TrimSpace(body.Description),
		body.AllowedDeptIDs, nonNilSlice(body.AllowedTables), body.MaxRows, body.TimeoutSec, enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_sql_datasource", "sql_datasource", id, map[string]any{
		"name": body.Name, "driver": drv, "allowed_depts": body.AllowedDeptIDs, "allowed_tables": body.AllowedTables,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "name": body.Name, "driver": drv, "masked_dsn": masked, "status": "created",
	})
}

func (s *Server) handleUpdateDataSource(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可修改数据源"})
		return
	}
	id := r.PathValue("id")
	exists, allowed := s.canAccessDataSource(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属数据源"})
		return
	}
	var body struct {
		Name           string   `json:"name"`
		DSN            string   `json:"dsn"`
		Description    string   `json:"description"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
		AllowedTables  []string `json:"allowed_tables"`
		MaxRows        int      `json:"max_rows"`
		TimeoutSec     int      `json:"timeout_sec"`
		Enabled        *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var encDSN, masked string
	if strings.TrimSpace(body.DSN) != "" {
		if err := validateDataSourceDSN(body.DSN, p.IsSuperAdmin()); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		enc, err := s.vault.Encrypt(strings.TrimSpace(body.DSN))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		encDSN = enc
		masked = drivers.MaskDSN(strings.TrimSpace(body.DSN))
	}
	if body.MaxRows <= 0 || body.MaxRows > 200 {
		body.MaxRows = 100
	}
	if body.TimeoutSec <= 0 || body.TimeoutSec > 30 {
		body.TimeoutSec = 10
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE sql_datasources
		SET name = COALESCE(NULLIF($2,''), name),
		    encrypted_dsn = CASE WHEN $3 <> '' THEN $3 ELSE encrypted_dsn END,
		    masked_dsn = CASE WHEN $4 <> '' THEN $4 ELSE masked_dsn END,
		    description = $5,
		    allowed_dept_ids = CASE WHEN array_length($6::text[], 1) > 0 THEN $6::text[] ELSE allowed_dept_ids END,
		    allowed_tables = $7::text[],
		    max_rows = $8,
		    timeout_sec = $9,
		    enabled = COALESCE($10, enabled),
		    updated_at = NOW()
		WHERE id = $1
	`, id, strings.TrimSpace(body.Name), encDSN, masked, strings.TrimSpace(body.Description),
		nonNilSlice(body.AllowedDeptIDs), nonNilSlice(body.AllowedTables), body.MaxRows, body.TimeoutSec, body.Enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_sql_datasource", "sql_datasource", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteDataSource(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可删除数据源"})
		return
	}
	id := r.PathValue("id")
	exists, allowed := s.canAccessDataSource(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属数据源"})
		return
	}
	if _, err := s.store.Pool.Exec(r.Context(), `DELETE FROM sql_datasources WHERE id=$1`, id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_sql_datasource", "sql_datasource", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleTestDataSource(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可测试数据源连通性"})
		return
	}
	id := r.PathValue("id")
	exists, allowed := s.canAccessDataSource(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权测试其他部门专属数据源"})
		return
	}
	var name, drv, encDSN string
	var allowedTables []string
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT name, driver, encrypted_dsn, COALESCE(allowed_tables,'{}') FROM sql_datasources WHERE id=$1
	`, id).Scan(&name, &drv, &encDSN, &allowedTables)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	dsn, err := s.vault.Decrypt(encDSN)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "解密 DSN 失败: " + err.Error()})
		return
	}
	ver, tables, latencyMs, tErr := drivers.TestPostgresDataSource(r.Context(), dsn, allowedTables)
	if tErr != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE sql_datasources SET last_status='error', last_tested_at=NOW() WHERE id=$1`, id)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "id": id, "name": name, "latency_ms": latencyMs, "error": tErr.Error(),
		})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE sql_datasources SET last_status='online', last_tested_at=NOW() WHERE id=$1`, id)
	s.audit(r.Context(), r, "test_sql_datasource", "sql_datasource", id, map[string]any{"ok": true, "tables": len(tables), "latency_ms": latencyMs})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "id": id, "name": name, "driver": drv, "version": ver,
		"tables": tables, "table_count": len(tables), "latency_ms": latencyMs,
		"message": fmt.Sprintf("只读事务连通成功（耗时 %dms，可查询 %d 张授权表）", latencyMs, len(tables)),
	})
}

func (s *Server) handleInspectDataSourceSchema(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可浏览数据源表结构"})
		return
	}
	id := r.PathValue("id")
	exists, allowed := s.canAccessDataSource(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他部门专属数据源表结构"})
		return
	}
	var name, encDSN string
	var allowedTables []string
	var timeoutSec int
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT name, encrypted_dsn, COALESCE(allowed_tables,'{}'), timeout_sec FROM sql_datasources WHERE id=$1
	`, id).Scan(&name, &encDSN, &allowedTables, &timeoutSec)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	dsn, err := s.vault.Decrypt(encDSN)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "解密 DSN 失败: " + err.Error()})
		return
	}
	tables, sErr := drivers.InspectPostgresSchema(r.Context(), dsn, allowedTables, timeoutSec)
	if sErr != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "id": id, "name": name, "error": sErr.Error(), "tables": []any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id, "name": name, "tables": tables, "count": len(tables)})
}

func (s *Server) handleQueryDataSource(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超管可在控制台试查只读 SQL"})
		return
	}
	id := r.PathValue("id")
	var body struct {
		SQL string `json:"sql"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.SQL) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "sql is required"})
		return
	}
	rawSQL := strings.TrimSpace(body.SQL)
	// Fast-fail read-only validation even before DB lookup so malicious writes are rejected immediately
	if _, err := drivers.ValidateReadOnlySQL(rawSQL, nil); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if s.store == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	exists, allowed := s.canAccessDataSource(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查询其他部门专属数据源"})
		return
	}
	var name, encDSN string
	var allowedTables []string
	var maxRows, timeoutSec int
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT name, encrypted_dsn, COALESCE(allowed_tables,'{}'), max_rows, timeout_sec FROM sql_datasources WHERE id=$1
	`, id).Scan(&name, &encDSN, &allowedTables, &maxRows, &timeoutSec)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "datasource not found"})
		return
	}
	dsn, err := s.vault.Decrypt(encDSN)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "解密 DSN 失败: " + err.Error()})
		return
	}
	res, qErr := drivers.QueryPostgresReadOnly(r.Context(), dsn, rawSQL, allowedTables, maxRows, timeoutSec)
	sqlPreview := rawSQL
	if len([]rune(sqlPreview)) > 240 {
		sqlPreview = string([]rune(sqlPreview)[:240]) + "..."
	}
	if qErr != nil {
		s.audit(r.Context(), r, "sql_datasource_query_rejected", "sql_datasource", id, map[string]any{"sql": sqlPreview, "error": qErr.Error()})
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": qErr.Error()})
		return
	}
	s.audit(r.Context(), r, "sql_datasource_query", "sql_datasource", id, map[string]any{
		"name": name, "sql": sqlPreview, "row_count": res.RowCount, "duration_ms": res.DurationMs,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"columns":     res.Columns,
		"rows":        res.Rows,
		"row_count":   res.RowCount,
		"truncated":   res.Truncated,
		"duration_ms": res.DurationMs,
	})
}
