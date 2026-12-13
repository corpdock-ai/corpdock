package api

import (
	"net/http"
	"testing"
)

func TestSessionContextAndConfirmRoutesRBAC(t *testing.T) {
	member := RequestPrincipal{UserID: "u-fin", Role: "member", DepartmentID: "dept-fin", DeptChain: []string{"dept-fin", "dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "u-sales", Role: "dept_admin", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}}

	// Self-scoped session context/compact/confirm endpoints must pass route RBAC (object-level canAccessSession enforces ownership)
	routes := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/sessions/sess-1/context-stats"},
		{http.MethodPost, "/api/v1/sessions/sess-1/compact"},
		{http.MethodPost, "/api/v1/sessions/sess-1/uncompact"},
		{http.MethodPost, "/api/v1/sessions/sess-1/confirm-action"},
		{http.MethodDelete, "/api/v1/sessions/sess-1/trusted-tools"},
		{http.MethodPut, "/api/v1/sessions/sess-1/pinned-instructions"},
		{http.MethodGet, "/api/v1/sessions/sess-1/debug-bundle"},
	}
	for _, rt := range routes {
		if ok, _, reason := EvaluateRouteRBAC(rt.method, rt.path, member); !ok {
			t.Fatalf("member should reach session-scoped %s %s (ownership checked by canAccessSession), denied: %s", rt.method, rt.path, reason)
		}
		if ok, _, reason := EvaluateRouteRBAC(rt.method, rt.path, deptAdmin); !ok {
			t.Fatalf("dept_admin should reach %s %s, denied: %s", rt.method, rt.path, reason)
		}
	}

	// Enterprise approvals decision endpoint stays strictly dept_admin+
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/approvals/appr-1/decision", member); ok {
		t.Fatal("member must remain blocked on admin /api/v1/approvals/{id}/decision")
	}
}
