package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSanitizeCSVCellFormulaInjectionAndNumericPreservation(t *testing.T) {
	dangerous := map[string]string{
		"=CMD|' /C calc'!A0":         "'=CMD|' /C calc'!A0",
		"+SUM(A1:A9)":                "'+SUM(A1:A9)",
		"-1+1":                       "'-1+1",
		"-cmd|'/c whoami'!A0":        "'-cmd|'/c whoami'!A0",
		"@SUM(1+1)*cmd|' /C'!A0":     "'@SUM(1+1)*cmd|' /C'!A0",
		"\t=HYPERLINK(\"http://x\")": "'\t=HYPERLINK(\"http://x\")",
		"\r+2+3":                     "'\r+2+3",
		"  =1+1":                     "'  =1+1",
		"-":                          "'-",
		"-.":                         "'-.",
		"-1.2.3":                     "'-1.2.3",
	}
	for in, want := range dangerous {
		if got := sanitizeCSVCell(in); got != want {
			t.Errorf("sanitizeCSVCell(%q) = %q, want %q", in, got, want)
		}
	}

	safe := []string{
		"",
		"550元/晚",
		"user-admin",
		"-0.1560",
		"-42",
		"-123456.789",
		"0.0000",
		"CorpDock 企坞",
	}
	for _, in := range safe {
		if got := sanitizeCSVCell(in); got != in {
			t.Errorf("sanitizeCSVCell(%q) mutated safe value to %q", in, got)
		}
	}
}

func TestBuildAuditQueryFiltersDeptScopingAndLikeEscaping(t *testing.T) {
	// 1) super_admin gets no department restriction; LIKE metacharacters are escaped
	reqAdmin := httptest.NewRequest(http.MethodGet, "/api/v1/audit/logs?q=100%25_test", nil)
	whereAdmin, argsAdmin := buildAuditQueryFilters(reqAdmin, RequestPrincipal{
		UserID: "user-admin", Role: "super_admin", DepartmentID: "dept-root",
	})
	if strings.Contains(whereAdmin, "department_id") {
		t.Fatalf("super_admin should not be department-scoped, got %q", whereAdmin)
	}
	if !strings.Contains(whereAdmin, "ESCAPE '\\'") {
		t.Fatalf("expected ESCAPE clause in ILIKE filter, got %q", whereAdmin)
	}
	if len(argsAdmin) != 1 || argsAdmin[0] != `100\%\_test` {
		t.Fatalf("expected escaped wildcard arg, got %#v", argsAdmin)
	}

	// 2) dept_admin MUST be scoped strictly to their own department / user_id
	reqDept := httptest.NewRequest(http.MethodGet, "/api/v1/audit/logs?action=login", nil)
	whereDept, argsDept := buildAuditQueryFilters(reqDept, RequestPrincipal{
		UserID: "user-sales1", Role: "dept_admin", DepartmentID: "dept-sales",
	})
	if !strings.Contains(whereDept, "department_id = $1") || !strings.Contains(whereDept, "actor_user_id = $2") {
		t.Fatalf("dept_admin must be strictly department-scoped, got %q", whereDept)
	}
	if len(argsDept) != 3 || argsDept[0] != "dept-sales" || argsDept[1] != "user-sales1" || argsDept[2] != "login" {
		t.Fatalf("unexpected dept_admin args: %#v", argsDept)
	}
}
