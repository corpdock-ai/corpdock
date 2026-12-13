package api

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandleRewindSessionValidation(t *testing.T) {
	srv := &Server{}

	// Negative up_to_seq must be rejected with 400
	reqNeg := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/sess-1/rewind", bytes.NewBufferString(`{"up_to_seq":-1}`))
	reqNeg.SetPathValue("id", "sess-1")
	recNeg := httptest.NewRecorder()
	srv.handleRewindSession(recNeg, reqNeg)
	if recNeg.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for negative up_to_seq, got %d", recNeg.Code)
	}

	// Zero up_to_seq (needed when editing & resending turn 1) must be accepted
	reqZero := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/sess-1/rewind", bytes.NewBufferString(`{"up_to_seq":0}`))
	reqZero.SetPathValue("id", "sess-1")
	recZero := httptest.NewRecorder()
	srv.handleRewindSession(recZero, reqZero)
	if recZero.Code != http.StatusOK {
		t.Fatalf("expected 200 for up_to_seq=0, got %d: %s", recZero.Code, recZero.Body.String())
	}
}
