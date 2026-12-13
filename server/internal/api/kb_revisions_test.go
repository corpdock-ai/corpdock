package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestKBDocRevisionsRBAC(t *testing.T) {
	path := "/api/v1/knowledge-bases/kb-company/documents/doc-1/revisions/rev-1/rollback"

	// Member must be blocked from rolling back KB policy revisions
	allowed, reqRole, _ := EvaluateRouteRBAC(http.MethodPost, path, RequestPrincipal{UserID: "user-fin1", Role: "member"})
	if allowed || reqRole != "dept_admin" {
		t.Fatalf("expected member blocked with dept_admin requirement, got allowed=%v reqRole=%s", allowed, reqRole)
	}

	// Dept admin and super admin pass route RBAC (handler then checks canAccessKB)
	for _, role := range []string{"dept_admin", "super_admin"} {
		ok, _, _ := EvaluateRouteRBAC(http.MethodPost, path, RequestPrincipal{UserID: "user-sales1", Role: role})
		if !ok {
			t.Fatalf("expected role %s allowed on KB doc rollback route", role)
		}
	}

	// Nil-store smoke for handleListKBDocRevisions
	srv := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/knowledge-bases/kb-company/documents/doc-1/revisions", nil)
	req.SetPathValue("id", "kb-company")
	req.SetPathValue("docId", "doc-1")
	rec := httptest.NewRecorder()
	srv.handleListKBDocRevisions(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on list revisions nil-store smoke, got %d", rec.Code)
	}
}
