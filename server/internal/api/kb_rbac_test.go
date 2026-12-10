package api

import (
	"net/http"
	"testing"
)

func TestKBMutationRouteRBAC(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}

	// Regular member cannot overwrite KB ACL/settings or delete KB
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/knowledge-bases/kb-finance", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on PUT /api/v1/knowledge-bases/kb-finance, got allowed=%v req=%s", allowed, req)
	}
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodDelete, "/api/v1/knowledge-bases/kb-finance", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on DELETE /api/v1/knowledge-bases/kb-finance, got allowed=%v req=%s", allowed, req)
	}
	// Member can still edit chunk / FAQ items within their authorized KB (handler enforces canAccessKB)
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/knowledge-bases/kb-finance/chunks/ch-1", member); !allowed {
		t.Fatalf("expected member allowed through route guard for sub-resource chunk edit (handler enforces canAccessKB)")
	}
	// Dept admin and super admin pass route guard (handler enforces canAccessKB for cross-dept isolation)
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/knowledge-bases/kb-finance", deptAdmin); !allowed {
		t.Fatalf("expected dept_admin allowed through route guard for KB update")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodDelete, "/api/v1/knowledge-bases/kb-finance", superAdmin); !allowed {
		t.Fatalf("expected super_admin allowed for KB delete")
	}
}
