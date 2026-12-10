package api

import (
	"net/http"
	"testing"
)

func TestEvalsReadRBAC(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin"}

	for _, p := range []string{"/api/v1/evals/suites", "/api/v1/evals/runs"} {
		if allowed, req, _ := EvaluateRouteRBAC(http.MethodGet, p, member); allowed || req != "dept_admin" {
			t.Fatalf("expected member blocked on GET %s, got allowed=%v req=%s", p, allowed, req)
		}
		if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, p, deptAdmin); !allowed {
			t.Fatalf("expected dept_admin allowed on GET %s", p)
		}
		if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, p, superAdmin); !allowed {
			t.Fatalf("expected super_admin allowed on GET %s", p)
		}
	}
}
