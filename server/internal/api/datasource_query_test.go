package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandleQueryDataSource_Guards(t *testing.T) {
	srv := &Server{}

	// 1. Member -> 403
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-fin1", Role: "member"})
	reqM := httptest.NewRequest(http.MethodPost, "/api/v1/datasources/ds-1/query", bytes.NewBufferString(`{"sql":"SELECT 1"}`)).WithContext(memberCtx)
	recM := httptest.NewRecorder()
	srv.handleQueryDataSource(recM, reqM)
	if recM.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member SQL query, got %d", recM.Code)
	}

	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-admin", Role: "super_admin"})

	// 2. Empty SQL -> 400
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/datasources/ds-1/query", bytes.NewBufferString(`{"sql":"   "}`)).WithContext(adminCtx)
	recEmpty := httptest.NewRecorder()
	srv.handleQueryDataSource(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty SQL, got %d", recEmpty.Code)
	}

	// 3. Write / destructive SQL -> 400 blocked BEFORE touching DB!
	for _, badSQL := range []string{
		"DELETE FROM users",
		"DROP TABLE orders",
		"SELECT 1; UPDATE users SET role='super_admin'",
		"INSERT INTO audit_logs VALUES ('x')",
	} {
		reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/datasources/ds-1/query", bytes.NewBufferString(`{"sql":"`+badSQL+`"}`)).WithContext(adminCtx)
		recBad := httptest.NewRecorder()
		srv.handleQueryDataSource(recBad, reqBad)
		if recBad.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 read-only block for %q, got %d (%s)", badSQL, recBad.Code, recBad.Body.String())
		}
	}

	// 4. Member schema inspection -> 403
	reqSM := httptest.NewRequest(http.MethodGet, "/api/v1/datasources/ds-1/schema", nil).WithContext(memberCtx)
	recSM := httptest.NewRecorder()
	srv.handleInspectDataSourceSchema(recSM, reqSM)
	if recSM.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member schema inspection, got %d", recSM.Code)
	}
}
