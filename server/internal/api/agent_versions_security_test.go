package api

import (
	"net/http"
	"testing"
)

func TestValidateTrafficWeights(t *testing.T) {
	if err := validateTrafficWeights(nil); err == nil {
		t.Fatalf("expected empty weights rejected")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 150, "v2": -50}); err == nil {
		t.Fatalf("expected negative weight rejected even when sum=100")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 60, "v2": 30}); err == nil {
		t.Fatalf("expected sum!=100 rejected")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 80, "v2": 20}); err != nil {
		t.Fatalf("expected valid 80/20 weights accepted, got: %v", err)
	}
}

func TestRuntimesListRBAC(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/runtimes", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on GET /api/v1/runtimes, got allowed=%v req=%s", allowed, req)
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/runtimes", deptAdmin); !allowed {
		t.Fatalf("expected dept_admin allowed on GET /api/v1/runtimes")
	}
}
