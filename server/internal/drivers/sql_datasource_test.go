package drivers

import (
	"strings"
	"testing"
)

func TestMaskDSN(t *testing.T) {
	got := MaskDSN("postgres://readonly_user:SuperSecret99!@10.0.1.5:5432/erp_prod?sslmode=disable")
	if strings.Contains(got, "SuperSecret99") || !strings.Contains(got, "****") {
		t.Fatalf("expected password masked, got %q", got)
	}
	kv := MaskDSN("host=10.0.1.5 user=erp password=MySecretPass dbname=sales")
	if strings.Contains(kv, "MySecretPass") || !strings.Contains(kv, "password=****") {
		t.Fatalf("expected kv password masked, got %q", kv)
	}
}

func TestValidateReadOnlySQLSecurity(t *testing.T) {
	// 1. Safe SELECT / WITH / string literals containing blocked words must PASS
	safeCases := []struct {
		sql    string
		tables []string
	}{
		{"SELECT id, name FROM orders WHERE status = 'deleted' ORDER BY id DESC LIMIT 10;", []string{"orders"}},
		{"-- Q4 report\nWITH region_sum AS (SELECT region, SUM(amount) AS total FROM orders GROUP BY region) SELECT * FROM region_sum", []string{"orders"}},
		{"/* comment */ SELECT count(*) FROM public.customers c JOIN orders o ON o.cid = c.id WHERE c.note LIKE '%update drop%'", []string{"customers", "orders"}},
		{"EXPLAIN SELECT * FROM orders LIMIT 5", []string{"orders"}},
	}
	for _, tc := range safeCases {
		if _, err := ValidateReadOnlySQL(tc.sql, tc.tables); err != nil {
			t.Fatalf("expected safe SQL to pass: %s\nerr=%v", tc.sql, err)
		}
	}

	// 2. Mutating, stacked-query, PG file/sleep, and table-whitelist violations must ALL FAIL
	blockedCases := []struct {
		name   string
		sql    string
		tables []string
	}{
		{"stacked_drop", "SELECT 1; DROP TABLE users", nil},
		{"direct_delete", "DELETE FROM orders WHERE id = 1", nil},
		{"direct_update", "UPDATE orders SET amount = 0", nil},
		{"cte_delete", "WITH x AS (DELETE FROM orders RETURNING *) SELECT * FROM x", nil},
		{"pg_read_file", "SELECT pg_read_file('/etc/passwd')", nil},
		{"pg_sleep", "SELECT pg_sleep(30)", nil},
		{"copy_out", "COPY orders TO PROGRAM 'id'", nil},
		{"table_not_whitelisted", "SELECT * FROM payroll_secrets", []string{"orders", "customers"}},
		{"join_not_whitelisted", "SELECT * FROM orders o JOIN credentials c ON true", []string{"orders"}},
		{"quoted_table_bypass", `SELECT * FROM "payroll_secrets"`, []string{"orders"}},
		{"schema_quoted_table_bypass", `SELECT * FROM "public"."payroll_secrets"`, []string{"orders"}},
		{"comma_join_bypass", "SELECT * FROM orders o, payroll_secrets p WHERE o.id = p.id", []string{"orders"}},
		{"comma_join_quoted_bypass", `SELECT * FROM orders AS o, "payroll_secrets" AS p`, []string{"orders"}},
		{"inline_comment_in_string_stacked", "SELECT '--'; DROP TABLE users", []string{"orders"}},
		{"block_comment_in_string_stacked", "SELECT '/*'; DELETE FROM orders", []string{"orders"}},
		{"unclosed_single_quote", "SELECT * FROM orders WHERE note = 'oops", []string{"orders"}},
		{"unclosed_block_comment", "SELECT * FROM orders /* oops", []string{"orders"}},
		{"quoted_pg_read_file", `SELECT "pg_read_file"('/etc/passwd') FROM orders`, []string{"orders"}},
	}
	for _, tc := range blockedCases {
		if _, err := ValidateReadOnlySQL(tc.sql, tc.tables); err == nil {
			t.Fatalf("expected case %q to be BLOCKED, but passed: %s", tc.name, tc.sql)
		}
	}

	// 3. Legitimate SQL containing comment markers inside string literals or quoted whitelisted tables must PASS
	edgeSafe := []struct {
		sql    string
		tables []string
	}{
		{"SELECT * FROM orders WHERE url = 'https://example.com/--test' AND note = 'a /* b */ c'", []string{"orders"}},
		{`SELECT * FROM "public"."orders" o, "customers" c WHERE o.cid = c.id`, []string{"orders", "customers"}},
		{"SELECT $$hello -- world; DROP TABLE x$$ AS msg FROM orders", []string{"orders"}},
	}
	for _, tc := range edgeSafe {
		if _, err := ValidateReadOnlySQL(tc.sql, tc.tables); err != nil {
			t.Fatalf("expected edge safe SQL to pass: %s\nerr=%v", tc.sql, err)
		}
	}
}
