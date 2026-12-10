package drivers

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
)

var (
	reLineComment  = regexp.MustCompile(`--[^\n]*`)
	reBlockComment = regexp.MustCompile(`(?s)/\*.*?\*/`)
	reKVPassword   = regexp.MustCompile(`(?i)(password\s*=\s*)(\S+)`)
	reCTEDef       = regexp.MustCompile(`(?i)(?:WITH|,)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(`)
	reTableRef     = regexp.MustCompile(`(?i)\b(?:FROM|JOIN)\s+([a-zA-Z_][a-zA-Z0-9_".]*)`)
)

// MaskDSN redacts database credentials from PostgreSQL URL or key=value DSNs for safe UI display.
func MaskDSN(dsn string) string {
	s := strings.TrimSpace(dsn)
	if s == "" {
		return ""
	}
	if strings.Contains(s, "://") {
		if u, err := url.Parse(s); err == nil {
			if u.User != nil {
				user := u.User.Username()
				if _, hasPass := u.User.Password(); hasPass {
					u.User = url.UserPassword(user, "****")
				}
			}
			// url.String() escapes '*' as %2A; restore readable mask
			return strings.ReplaceAll(u.String(), "%2A", "*")
		}
	}
	return reKVPassword.ReplaceAllString(s, "${1}****")
}

// stripSQLCommentsAndStrings removes SQL comments and replaces single-quoted string literals
// with '' so keyword & table checks never false-positive on user filter values like WHERE status='deleted'.
func stripSQLCommentsAndStrings(raw string) string {
	noBlock := reBlockComment.ReplaceAllString(raw, " ")
	noLine := reLineComment.ReplaceAllString(noBlock, " ")

	var b strings.Builder
	b.Grow(len(noLine))
	inSingle := false
	for i := 0; i < len(noLine); i++ {
		ch := noLine[i]
		if ch == '\'' {
			if inSingle {
				// Escaped single quote '' inside string literal
				if i+1 < len(noLine) && noLine[i+1] == '\'' {
					i++
					continue
				}
				inSingle = false
				b.WriteByte('\'')
			} else {
				inSingle = true
				b.WriteByte('\'')
			}
			continue
		}
		if !inSingle {
			b.WriteByte(ch)
		}
	}
	return strings.TrimSpace(b.String())
}

// ValidateReadOnlySQL enforces strict read-only SQL governance:
// 1. Single statement only (rejects stacked queries like `SELECT 1; DROP TABLE ...`)
// 2. Leading verb must be SELECT / WITH / EXPLAIN / SHOW
// 3. Blocks all DDL, DML, privilege changes, and dangerous PG file/sleep/network functions outside string literals
// 4. Enforces optional allowedTables whitelist (excluding CTE aliases)
func ValidateReadOnlySQL(rawSQL string, allowedTables []string) (string, error) {
	trimmed := strings.TrimSpace(rawSQL)
	if trimmed == "" {
		return "", errors.New("SQL 查询语句不能为空")
	}

	sanitized := stripSQLCommentsAndStrings(trimmed)
	if sanitized == "" {
		return "", errors.New("SQL 查询语句不能为空")
	}

	// Allow at most a single trailing semicolon; reject any internal semicolon (stacked queries)
	noTrail := strings.TrimRight(sanitized, " \t\r\n;")
	if strings.Contains(noTrail, ";") {
		return "", errors.New("安全拦截：禁止执行多语句拼接 SQL（仅允许单条只读查询）")
	}

	// Tokenize words outside string literals
	upperTokens := tokenizeSQLWords(noTrail)
	if len(upperTokens) == 0 {
		return "", errors.New("无法解析 SQL 关键字")
	}
	lead := upperTokens[0]
	if lead != "SELECT" && lead != "WITH" && lead != "EXPLAIN" && lead != "SHOW" {
		return "", fmt.Errorf("安全拦截：仅允许 SELECT / WITH / EXPLAIN / SHOW 只读查询（收到 %s）", lead)
	}

	forbidden := map[string]bool{
		"INSERT": true, "UPDATE": true, "DELETE": true, "DROP": true, "ALTER": true,
		"TRUNCATE": true, "CREATE": true, "GRANT": true, "REVOKE": true, "COPY": true,
		"CALL": true, "DO": true, "SET": true, "VACUUM": true, "LOCK": true, "MERGE": true,
		"REINDEX": true, "CLUSTER": true, "COMMENT": true, "EXEC": true, "EXECUTE": true,
		"PG_SLEEP": true, "PG_READ_FILE": true, "PG_READ_BINARY_FILE": true,
		"PG_LS_DIR": true, "PG_STAT_FILE": true, "PG_TERMINATE_BACKEND": true,
		"PG_CANCEL_BACKEND": true, "DBLINK": true, "DBLINK_EXEC": true,
		"LO_IMPORT": true, "LO_EXPORT": true, "INTO": true,
	}
	for _, tok := range upperTokens {
		if forbidden[tok] {
			return "", fmt.Errorf("安全拦截：只读数据源禁止包含高危或写入关键字 `%s`", tok)
		}
	}

	if len(allowedTables) > 0 {
		allowSet := map[string]bool{}
		for _, t := range allowedTables {
			clean := strings.ToLower(strings.Trim(strings.TrimSpace(t), `"`))
			if clean != "" {
				allowSet[clean] = true
			}
		}
		if len(allowSet) > 0 {
			cteNames := map[string]bool{}
			for _, m := range reCTEDef.FindAllStringSubmatch(noTrail, -1) {
				if len(m) > 1 {
					cteNames[strings.ToLower(strings.TrimSpace(m[1]))] = true
				}
			}
			for _, m := range reTableRef.FindAllStringSubmatch(noTrail, -1) {
				if len(m) < 2 {
					continue
				}
				ref := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(m[1]), `"`, ""))
				if ref == "" || cteNames[ref] || strings.HasPrefix(ref, "(") {
					continue
				}
				base := ref
				if idx := strings.LastIndex(ref, "."); idx >= 0 {
					base = ref[idx+1:]
				}
				if !allowSet[ref] && !allowSet[base] {
					return "", fmt.Errorf("表白名单拦截：当前数据源仅允许查询表 %v，不允许访问 `%s`", allowedTables, ref)
				}
			}
		}
	}

	return strings.TrimRight(trimmed, " \t\r\n;"), nil
}

func tokenizeSQLWords(s string) []string {
	var out []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, strings.ToUpper(cur.String()))
			cur.Reset()
		}
	}
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			cur.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	return out
}

// SQLQueryResult holds formatted read-only query output.
type SQLQueryResult struct {
	Columns    []string         `json:"columns"`
	Rows       []map[string]any `json:"rows"`
	RowCount   int              `json:"row_count"`
	Truncated  bool             `json:"truncated"`
	DurationMs int64            `json:"duration_ms"`
}

// SQLSchemaTable describes a discovered table & its columns.
type SQLSchemaTable struct {
	Schema  string   `json:"schema"`
	Table   string   `json:"table"`
	Columns []string `json:"columns"`
}

// TestPostgresDataSource verifies live read-only connectivity, retrieves PG version, and lists accessible tables.
func TestPostgresDataSource(ctx context.Context, dsn string, allowedTables []string) (version string, tables []string, latencyMs int64, err error) {
	start := time.Now()
	tCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	conn, err := pgx.Connect(tCtx, dsn)
	if err != nil {
		return "", nil, time.Since(start).Milliseconds(), fmt.Errorf("连接 PostgreSQL 失败: %w", err)
	}
	defer conn.Close(context.Background())

	tx, err := conn.BeginTx(tCtx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return "", nil, time.Since(start).Milliseconds(), fmt.Errorf("开启只读事务失败: %w", err)
	}
	defer tx.Rollback(context.Background())

	_ = tx.QueryRow(tCtx, `SELECT version()`).Scan(&version)
	schemaTables, sErr := inspectTablesInTx(tCtx, tx, allowedTables)
	if sErr == nil {
		for _, st := range schemaTables {
			tables = append(tables, st.Table)
		}
	}
	return version, tables, time.Since(start).Milliseconds(), nil
}

// InspectPostgresSchema returns tables & columns from information_schema inside a strict READ ONLY transaction.
func InspectPostgresSchema(ctx context.Context, dsn string, allowedTables []string, timeoutSec int) ([]SQLSchemaTable, error) {
	if timeoutSec <= 0 || timeoutSec > 30 {
		timeoutSec = 10
	}
	tCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	conn, err := pgx.Connect(tCtx, dsn)
	if err != nil {
		return nil, fmt.Errorf("连接 PostgreSQL 失败: %w", err)
	}
	defer conn.Close(context.Background())

	tx, err := conn.BeginTx(tCtx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, fmt.Errorf("开启只读事务失败: %w", err)
	}
	defer tx.Rollback(context.Background())

	_, _ = tx.Exec(tCtx, fmt.Sprintf(`SET LOCAL statement_timeout = '%ds'`, timeoutSec))
	return inspectTablesInTx(tCtx, tx, allowedTables)
}

func inspectTablesInTx(ctx context.Context, tx pgx.Tx, allowedTables []string) ([]SQLSchemaTable, error) {
	rows, err := tx.Query(ctx, `
		SELECT table_schema, table_name, column_name, data_type
		FROM information_schema.columns
		WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
		ORDER BY table_schema, table_name, ordinal_position
		LIMIT 800
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	allowSet := map[string]bool{}
	for _, t := range allowedTables {
		clean := strings.ToLower(strings.TrimSpace(t))
		if clean != "" {
			allowSet[clean] = true
		}
	}

	idxMap := map[string]int{}
	var out []SQLSchemaTable
	for rows.Next() {
		var sc, tbl, col, dt string
		if rows.Scan(&sc, &tbl, &col, &dt) != nil {
			continue
		}
		if len(allowSet) > 0 && !allowSet[strings.ToLower(tbl)] && !allowSet[strings.ToLower(sc+"."+tbl)] {
			continue
		}
		key := sc + "." + tbl
		idx, ok := idxMap[key]
		if !ok {
			idx = len(out)
			idxMap[key] = idx
			out = append(out, SQLSchemaTable{Schema: sc, Table: tbl})
		}
		out[idx].Columns = append(out[idx].Columns, fmt.Sprintf("%s (%s)", col, dt))
	}
	return out, nil
}

// QueryPostgresReadOnly validates SQL, enforces PG kernel-level READ ONLY transaction + statement_timeout + row cap.
func QueryPostgresReadOnly(ctx context.Context, dsn, rawSQL string, allowedTables []string, maxRows, timeoutSec int) (*SQLQueryResult, error) {
	cleanSQL, err := ValidateReadOnlySQL(rawSQL, allowedTables)
	if err != nil {
		return nil, err
	}
	if maxRows <= 0 {
		maxRows = 100
	}
	if maxRows > 200 {
		maxRows = 200
	}
	if timeoutSec <= 0 || timeoutSec > 30 {
		timeoutSec = 10
	}

	start := time.Now()
	qCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	conn, err := pgx.Connect(qCtx, dsn)
	if err != nil {
		return nil, fmt.Errorf("连接 PostgreSQL 失败: %w", err)
	}
	defer conn.Close(context.Background())

	tx, err := conn.BeginTx(qCtx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, fmt.Errorf("开启只读事务失败: %w", err)
	}
	defer tx.Rollback(context.Background())

	_, _ = tx.Exec(qCtx, fmt.Sprintf(`SET LOCAL statement_timeout = '%ds'`, timeoutSec))

	rows, err := tx.Query(qCtx, cleanSQL)
	if err != nil {
		return nil, fmt.Errorf("只读 SQL 执行失败: %w", err)
	}
	defer rows.Close()

	fds := rows.FieldDescriptions()
	cols := make([]string, len(fds))
	for i, fd := range fds {
		cols[i] = fd.Name
	}

	resRows := make([]map[string]any, 0, min(maxRows, 32))
	truncated := false
	for rows.Next() {
		if len(resRows) >= maxRows {
			truncated = true
			break
		}
		vals, vErr := rows.Values()
		if vErr != nil {
			continue
		}
		rowObj := make(map[string]any, len(cols))
		for i, col := range cols {
			if i >= len(vals) || vals[i] == nil {
				rowObj[col] = nil
				continue
			}
			switch v := vals[i].(type) {
			case string:
				rowObj[col] = truncateRuneStr(v, 220)
			case []byte:
				rowObj[col] = truncateRuneStr(string(v), 220)
			case time.Time:
				rowObj[col] = v.Format(time.RFC3339)
			default:
				rowObj[col] = v
			}
		}
		resRows = append(resRows, rowObj)
	}

	return &SQLQueryResult{
		Columns:    cols,
		Rows:       resRows,
		RowCount:   len(resRows),
		Truncated:  truncated,
		DurationMs: time.Since(start).Milliseconds(),
	}, nil
}
