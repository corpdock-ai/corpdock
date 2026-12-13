package api

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBatchTransferUsersRBACAndValidation(t *testing.T) {
	for _, role := range []string{"member", "dept_admin"} {
		ok, reqRole, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/users/batch-transfer", RequestPrincipal{UserID: "u1", Role: role})
		if ok || reqRole != "super_admin" {
			t.Fatalf("role %s must be blocked on batch-transfer (got ok=%v reqRole=%s)", role, ok, reqRole)
		}
	}

	srv := &Server{}
	// Empty selection -> 400
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/users/batch-transfer", bytes.NewBufferString(`{"user_ids":[],"department_id":"dept-sales"}`))
	recEmpty := httptest.NewRecorder()
	srv.handleBatchTransferUsers(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty user_ids, got %d", recEmpty.Code)
	}

	// Negative budget -> 400
	reqNeg := httptest.NewRequest(http.MethodPost, "/api/v1/users/batch-transfer", bytes.NewBufferString(`{"user_ids":["u1"],"monthly_budget_usd":-5}`))
	recNeg := httptest.NewRecorder()
	srv.handleBatchTransferUsers(recNeg, reqNeg)
	if recNeg.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for negative budget, got %d", recNeg.Code)
	}

	// Valid nil-store smoke -> 200
	reqOk := httptest.NewRequest(http.MethodPost, "/api/v1/users/batch-transfer", bytes.NewBufferString(`{"user_ids":["u1","u2"],"department_id":"dept-sales","monthly_budget_usd":50}`))
	recOk := httptest.NewRecorder()
	srv.handleBatchTransferUsers(recOk, reqOk)
	if recOk.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid nil-store batch-transfer, got %d: %s", recOk.Code, recOk.Body.String())
	}
}
