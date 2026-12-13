package api

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBatchDeleteSessionsValidation(t *testing.T) {
	srv := &Server{}

	// 1. Empty array -> 400
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/batch-delete", bytes.NewBufferString(`{"session_ids":[]}`))
	recEmpty := httptest.NewRecorder()
	srv.handleBatchDeleteSessions(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("empty expected 400, got %d", recEmpty.Code)
	}

	// 2. >50 sessions -> 400
	ids := make([]string, 52)
	for i := range ids {
		ids[i] = `"sess-x"`
	}
	reqOver := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/batch-delete", bytes.NewBufferString(`{"session_ids":[`+strings.Join(ids, ",")+`]}`))
	recOver := httptest.NewRecorder()
	srv.handleBatchDeleteSessions(recOver, reqOver)
	if recOver.Code != http.StatusBadRequest {
		t.Fatalf(">50 expected 400, got %d", recOver.Code)
	}

	// 3. Valid input with nil store -> 503
	reqNil := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/batch-delete", bytes.NewBufferString(`{"session_ids":["sess-1"]}`))
	recNil := httptest.NewRecorder()
	srv.handleBatchDeleteSessions(recNil, reqNil)
	if recNil.Code != http.StatusServiceUnavailable {
		t.Fatalf("nil store expected 503, got %d", recNil.Code)
	}
}
