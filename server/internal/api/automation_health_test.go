package api

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClassifySchedulerStatusAndHealthHandler(t *testing.T) {
	if got := classifySchedulerStatus(0, 0, 0); got != "healthy" {
		t.Fatalf("idle scheduler should be healthy, got %q", got)
	}
	if got := classifySchedulerStatus(1, 10, 0); got != "healthy" {
		t.Fatalf("10%% failure with no currently failing tasks should be healthy, got %q", got)
	}
	if got := classifySchedulerStatus(4, 10, 0); got != "degraded" {
		t.Fatalf("40%% failure rate should be degraded, got %q", got)
	}
	if got := classifySchedulerStatus(0, 5, 1); got != "degraded" {
		t.Fatalf("active failing task should mark scheduler degraded, got %q", got)
	}

	srv := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/automations/health", nil)
	rec := httptest.NewRecorder()
	srv.handleAutomationHealth(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 from health handler, got %d", rec.Code)
	}
	if !bytes.Contains(rec.Body.Bytes(), []byte(`"scheduler_status":"healthy"`)) {
		t.Fatalf("unexpected health response: %s", rec.Body.String())
	}
}
