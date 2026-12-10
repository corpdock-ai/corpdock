package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBuildAuditQueryFilters(t *testing.T) {
	admin := RequestPrincipal{UserID: "user-admin", Role: "super_admin", DepartmentID: "dept-root"}

	// Empty query -> no WHERE clause for super_admin
	rEmpty := httptest.NewRequest(http.MethodGet, "/api/v1/audit/logs", nil)
	where, args := buildAuditQueryFilters(rEmpty, admin)
	if where != "" || len(args) != 0 {
		t.Fatalf("expected empty filter, got where=%q args=%v", where, args)
	}

	// Combined filters -> parameterized placeholders $1, $2, $3, $4
	rAll := httptest.NewRequest(http.MethodGet, "/api/v1/audit/logs?q=admin&action=rbac_denied&security_only=1&days=7", nil)
	where, args = buildAuditQueryFilters(rAll, admin)
	if len(args) != 4 {
		t.Fatalf("expected 4 args, got %d (%v)", len(args), args)
	}
	for _, want := range []string{"WHERE", "$1", "action = $2", "action = ANY($3::text[])", "INTERVAL '1 day'"} {
		if !strings.Contains(where, want) {
			t.Fatalf("expected %q in whereSQL: %s", want, where)
		}
	}

	// Out-of-bounds days ignored safely
	rBadDays := httptest.NewRequest(http.MethodGet, "/api/v1/audit/logs?days=9999", nil)
	where, args = buildAuditQueryFilters(rBadDays, admin)
	if where != "" || len(args) != 0 {
		t.Fatalf("expected out-of-range days to be ignored, got where=%q args=%v", where, args)
	}
}
