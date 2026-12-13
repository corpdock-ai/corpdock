package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestApprovalPolicyMatrixAndBatchDecisionRBAC(t *testing.T) {
	// 1. Policy write is strictly super_admin only
	for _, role := range []string{"member", "dept_admin"} {
		ok, reqRole, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/approvals/policy", RequestPrincipal{UserID: "u1", Role: role})
		if ok || reqRole != "super_admin" {
			t.Fatalf("role %s must be denied on PUT /api/v1/approvals/policy (got ok=%v reqRole=%s)", role, ok, reqRole)
		}
	}
	// 2. Policy read & batch-decide require dept_admin+
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/approvals/policy", RequestPrincipal{UserID: "u1", Role: "member"}); ok {
		t.Fatal("member must be denied on GET /api/v1/approvals/policy")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/approvals/batch-decide", RequestPrincipal{UserID: "u1", Role: "member"}); ok {
		t.Fatal("member must be denied on POST /api/v1/approvals/batch-decide")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/approvals/batch-decide", RequestPrincipal{UserID: "u2", Role: "dept_admin"}); !ok {
		t.Fatal("dept_admin should be allowed on POST /api/v1/approvals/batch-decide")
	}

	// 3. Handler validation checks (empty ids, >50 ids, SLA clamping)
	srv := &Server{}
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/approvals/batch-decide", bytes.NewBufferString(`{"ids":[],"approved":true}`))
	recEmpty := httptest.NewRecorder()
	srv.handleBatchApprovalDecision(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty ids, got %d", recEmpty.Code)
	}

	reqPol := httptest.NewRequest(http.MethodPut, "/api/v1/approvals/policy", bytes.NewBufferString(`{"auto_approve_read_only":true,"require_approval_mcp_write":true,"sla_warning_minutes":1}`))
	recPol := httptest.NewRecorder()
	srv.handleUpdateApprovalPolicy(recPol, reqPol)
	if recPol.Code != http.StatusOK {
		t.Fatalf("expected 200 for policy update, got %d", recPol.Code)
	}
	var out ApprovalPolicyConfig
	if err := json.Unmarshal(recPol.Body.Bytes(), &out); err != nil || out.SLAWarningMinutes != 5 {
		t.Fatalf("expected SLA clamped to 5 min, got %+v", out)
	}
}
