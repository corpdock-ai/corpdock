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
	reKVPassword = regexp.MustCompile(`(?i)(password\s*=\s*)(\S+)`)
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

// matchDollarQuoteTag checks whether s[pos:] begins a valid PostgreSQL dollar-quote tag ($tag$ or $$).
func matchDollarQuoteTag(s string, pos int) (string, bool) {
	if pos >= len(s) || s[pos] != '$' {
		return "", false
	}
	j := pos + 1
	if j < len(s) && s[j] == '$' {
		return "$$", true
	}
	if j < len(s) && (s[j] == '_' || (s[j] >= 'a' && s[j] <= 'z') || (s[j] >= 'A' && s[j] <= 'Z')) {
		j++
		for j < len(s) && (s[j] == '_' || (s[j] >= 'a' && s[j] <= 'z') || (s[j] >= 'A' && s[j] <= 'Z') || (s[j] >= '0' && s[j] <= '9')) {
			j++
		}
		if j < len(s) && s[j] == '$' {
			return s[pos : j+1], true
		}
	}
	return "", false
}

// stripSQLCommentsAndStrings performs a single-pass lexical scan of SQL so that:
//   - String literals ('...' with '' escapes, and PostgreSQL $tag$...$tag$ dollar-quoted strings) are parsed
//     BEFORE comments, preventing `'--'; DROP TABLE ...` or `'/*'` from tricking regex-based stripping.
//   - Comments (-- ... and nested /* ... */) outside strings are replaced by spaces.
//   - Double-quoted identifiers ("users") are preserved intact so table-whitelist enforcement inspects them.
func stripSQLCommentsAndStrings(raw string) (string, error) {
	var b strings.Builder
	b.Grow(len(raw))
	n := len(raw)
	for i := 0; i < n; {
		ch := raw[i]
		// 1. Single-quoted string literal
		if ch == '\'' {
			b.WriteString("''")
			i++
			closed := false
			for i < n {
				if raw[i] == '\'' {
					if i+1 < n && raw[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return "", errors.New("SQL 语法错误：存在未闭合的单引号字符串")
			}
			continue
		}
		// 2. Double-quoted identifier (preserve intact so quoted table names are validated!)
		if ch == '"' {
			start := i
			i++
			closed := false
			for i < n {
				if raw[i] == '"' {
					if i+1 < n && raw[i+1] == '"' {
						i += 2
						continue
					}
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return "", errors.New("SQL 语法错误：存在未闭合的双引号标识符")
			}
			b.WriteString(raw[start:i])
			continue
		}
		// 3. PostgreSQL dollar-quoted string literal ($tag$...$tag$)
		if ch == '$' {
			if tag, ok := matchDollarQuoteTag(raw, i); ok {
				b.WriteString("''")
				i += len(tag)
				endIdx := strings.Index(raw[i:], tag)
				if endIdx < 0 {
					return "", errors.New("SQL 语法错误：存在未闭合的 Dollar-Quoted 字符串")
				}
				i += endIdx + len(tag)
				continue
			}
		}
		// 4. Line comment (-- ...)
		if ch == '-' && i+1 < n && raw[i+1] == '-' {
			b.WriteByte(' ')
			i += 2
			for i < n && raw[i] != '\n' {
				i++
			}
			continue
		}
		// 5. Block comment (/* ... */, supporting PostgreSQL nested comments)
		if ch == '/' && i+1 < n && raw[i+1] == '*' {
			b.WriteByte(' ')
			i += 2
			depth := 1
			for i < n && depth > 0 {
				if raw[i] == '/' && i+1 < n && raw[i+1] == '*' {
					depth++
					i += 2
				} else if raw[i] == '*' && i+1 < n && raw[i+1] == '/' {
					depth--
					i += 2
				} else {
					i++
				}
			}
			if depth > 0 {
				return "", errors.New("SQL 语法错误：存在未闭合的块注释 /*")
			}
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return strings.TrimSpace(b.String()), nil
}

type sqlLexKind int

const (
	sqlTokWord sqlLexKind = iota
	sqlTokQuotedIdent
	sqlTokPunct
)

type sqlLexTok struct {
	kind  sqlLexKind
	raw   string
	upper string
}

func lexSanitizedSQL(s string) []sqlLexTok {
	var out []sqlLexTok
	n := len(s)
	for i := 0; i < n; {
		ch := s[i]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			i++
			continue
		}
		if ch == '\'' {
			// Skip neutralized '' literal
			i += 2
			continue
		}
		if ch == '"' {
			i++
			var sb strings.Builder
			for i < n {
				if s[i] == '"' {
					if i+1 < n && s[i+1] == '"' {
						sb.WriteByte('"')
						i += 2
						continue
					}
					i++
					break
				}
				sb.WriteByte(s[i])
				i++
			}
			val := sb.String()
			out = append(out, sqlLexTok{kind: sqlTokQuotedIdent, raw: val, upper: strings.ToUpper(val)})
			continue
		}
		if unicode.IsLetter(rune(ch)) || ch == '_' || ch >= 0x80 {
			start := i
			for i < n {
				r := rune(s[i])
				if unicode.IsLetter(r) || unicode.IsDigit(r) || s[i] == '_' || s[i] == '$' || s[i] >= 0x80 {
					i++
				} else {
					break
				}
			}
			val := s[start:i]
			out = append(out, sqlLexTok{kind: sqlTokWord, raw: val, upper: strings.ToUpper(val)})
			continue
		}
		if ch >= '0' && ch <= '9' {
			for i < n && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.') {
				i++
			}
			continue
		}
		out = append(out, sqlLexTok{kind: sqlTokPunct, raw: string(ch), upper: string(ch)})
		i++
	}
	return out
}

func isSQLClauseStopWord(upper string) bool {
	switch upper {
	case "WHERE", "GROUP", "HAVING", "ORDER", "LIMIT", "OFFSET", "FETCH",
		"UNION", "INTERSECT", "EXCEPT", "WINDOW", "FOR", "SET", "VALUES",
		"SELECT", "RETURNING", "ON", "USING", "JOIN", "INNER", "LEFT",
		"RIGHT", "FULL", "CROSS", "NATURAL", "OUTER", "INTO":
		return true
	}
	return false
}

func isSQLIdentTok(t sqlLexTok) bool {
	return t.kind == sqlTokWord || t.kind == sqlTokQuotedIdent
}

func extractSQLCTENames(toks []sqlLexTok) map[string]bool {
	ctes := map[string]bool{}
	depth := 0
	for i := 0; i < len(toks); i++ {
		if toks[i].kind == sqlTokPunct {
			if toks[i].raw == "(" {
				depth++
			} else if toks[i].raw == ")" && depth > 0 {
				depth--
			}
			continue
		}
		if toks[i].kind == sqlTokWord && toks[i].upper == "WITH" {
			j := i + 1
			if j < len(toks) && toks[j].kind == sqlTokWord && toks[j].upper == "RECURSIVE" {
				j++
			}
			cteDepth := depth
			for j < len(toks) {
				if !isSQLIdentTok(toks[j]) {
					break
				}
				name := strings.ToLower(toks[j].raw)
				j++
				// Optional column list: cte_name(a, b)
				if j < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
					d := 1
					j++
					for j < len(toks) && d > 0 {
						if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
							d++
						} else if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
							d--
						}
						j++
					}
				}
				if j >= len(toks) || toks[j].kind != sqlTokWord || toks[j].upper != "AS" {
					break
				}
				j++
				// Optional [NOT] MATERIALIZED
				if j < len(toks) && toks[j].kind == sqlTokWord && toks[j].upper == "NOT" {
					j++
				}
				if j < len(toks) && toks[j].kind == sqlTokWord && toks[j].upper == "MATERIALIZED" {
					j++
				}
				if j >= len(toks) || toks[j].kind != sqlTokPunct || toks[j].raw != "(" {
					break
				}
				ctes[name] = true
				// Skip CTE body (...) to look for another comma-separated CTE
				d := 1
				j++
				for j < len(toks) && d > 0 {
					if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
						d++
					} else if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
						d--
					}
					j++
				}
				_ = cteDepth
				if j < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "," {
					j++
					continue
				}
				break
			}
		}
	}
	return ctes
}

// extractSQLTableRefs extracts all referenced table names from FROM (including comma-joins) and JOIN clauses,
// accurately supporting quoted identifiers ("users", "public"."orders"), schema prefixes, and subqueries.
func extractSQLTableRefs(toks []sqlLexTok) []string {
	var refs []string
	parseOneTable := func(idx int) (ref string, nextIdx int, ok bool) {
		j := idx
		for j < len(toks) && toks[j].kind == sqlTokWord && (toks[j].upper == "ONLY" || toks[j].upper == "LATERAL") {
			j++
		}
		if j >= len(toks) {
			return "", j, false
		}
		// Subquery / parenthesized join expression: skip outer parens here; outer loop inspects inner FROM/JOIN.
		if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
			d := 1
			j++
			for j < len(toks) && d > 0 {
				if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
					d++
				} else if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
					d--
				}
				j++
			}
			return "", j, false
		}
		if !isSQLIdentTok(toks[j]) || (toks[j].kind == sqlTokWord && isSQLClauseStopWord(toks[j].upper)) {
			return "", j, false
		}
		parts := []string{toks[j].raw}
		j++
		for j+1 < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "." && isSQLIdentTok(toks[j+1]) {
			parts = append(parts, toks[j+1].raw)
			j += 2
		}
		// Table-valued function call like unnest(...) or generate_series(...): skip args, not a table name
		if j < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
			d := 1
			j++
			for j < len(toks) && d > 0 {
				if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
					d++
				} else if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
					d--
				}
				j++
			}
			return "", j, false
		}
		return strings.ToLower(strings.Join(parts, ".")), j, true
	}

	skipAlias := func(j int) int {
		if j < len(toks) && toks[j].kind == sqlTokWord && toks[j].upper == "AS" {
			j++
		}
		if j < len(toks) && isSQLIdentTok(toks[j]) && !(toks[j].kind == sqlTokWord && isSQLClauseStopWord(toks[j].upper)) {
			j++
			// Optional column alias list: AS t(c1, c2)
			if j < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
				d := 1
				j++
				for j < len(toks) && d > 0 {
					if toks[j].kind == sqlTokPunct && toks[j].raw == "(" {
						d++
					} else if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
						d--
					}
					j++
				}
			}
		}
		return j
	}

	for i := 0; i < len(toks); i++ {
		if toks[i].kind != sqlTokWord {
			continue
		}
		if toks[i].upper == "JOIN" {
			if ref, next, ok := parseOneTable(i + 1); ok && ref != "" {
				refs = append(refs, ref)
				_ = next
			}
			continue
		}
		if toks[i].upper == "FROM" {
			// Skip EXTRACT(field FROM expr) / TRIM(... FROM ...) / SUBSTRING(... FROM ...) false positives?
			// Actually if preceding token inside a function isn't a query clause, we still check safely:
			// only treat FROM as table clause when not immediately inside EXTRACT(...) / TRIM(...) / POSITION(...)
			j := i + 1
			for j < len(toks) {
				if toks[j].kind == sqlTokPunct && toks[j].raw == ")" {
					break
				}
				if toks[j].kind == sqlTokWord && isSQLClauseStopWord(toks[j].upper) {
					break
				}
				ref, next, ok := parseOneTable(j)
				if ok && ref != "" {
					refs = append(refs, ref)
				}
				if next == j {
					break
				}
				j = skipAlias(next)
				if j < len(toks) && toks[j].kind == sqlTokPunct && toks[j].raw == "," {
					j++
					continue
				}
				break
			}
		}
	}
	return refs
}

// ValidateReadOnlySQL enforces strict read-only SQL governance:
// 1. Single statement only (rejects stacked queries like `SELECT 1; DROP TABLE ...`)
// 2. Leading verb must be SELECT / WITH / EXPLAIN / SHOW
// 3. Blocks all DDL, DML, privilege changes, and dangerous PG file/sleep/network functions outside string literals
// 4. Enforces optional allowedTables whitelist (including quoted identifiers, schema.table, and comma joins, excluding CTE aliases)
func ValidateReadOnlySQL(rawSQL string, allowedTables []string) (string, error) {
	trimmed := strings.TrimSpace(rawSQL)
	if trimmed == "" {
		return "", errors.New("SQL 查询语句不能为空")
	}

	sanitized, err := stripSQLCommentsAndStrings(trimmed)
	if err != nil {
		return "", err
	}
	if sanitized == "" {
		return "", errors.New("SQL 查询语句不能为空")
	}

	// Allow at most a single trailing semicolon; reject any internal semicolon (stacked queries)
	noTrail := strings.TrimRight(sanitized, " \t\r\n;")
	if strings.Contains(noTrail, ";") {
		return "", errors.New("安全拦截：禁止执行多语句拼接 SQL（仅允许单条只读查询）")
	}

	toks := lexSanitizedSQL(noTrail)
	var upperTokens []string
	for _, t := range toks {
		if t.kind == sqlTokWord || t.kind == sqlTokQuotedIdent {
			upperTokens = append(upperTokens, t.upper)
		}
	}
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
	for _, tok := range toks {
		if tok.kind == sqlTokWord && forbidden[tok.upper] {
			return "", fmt.Errorf("安全拦截：只读数据源禁止包含高危或写入关键字 `%s`", tok.upper)
		}
		// Also block quoted function names like "pg_read_file"(...) or "pg_sleep"(...)
		if tok.kind == sqlTokQuotedIdent && strings.HasPrefix(tok.upper, "PG_") && forbidden[tok.upper] {
			return "", fmt.Errorf("安全拦截：只读数据源禁止调用高危系统函数 `%s`", tok.raw)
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
			cteNames := extractSQLCTENames(toks)
			for _, ref := range extractSQLTableRefs(toks) {
				if ref == "" || cteNames[ref] {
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
