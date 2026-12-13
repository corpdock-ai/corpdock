package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestKBReviewRadarAndBatchReviewValidation(t *testing.T) {
	srv := &Server{}

	// 1. Nil-store radar returns empty structure cleanly
	req := httptest.NewRequest(http.MethodGet, "/api/v1/knowledge-bases/review-radar", nil)
	rec := httptest.NewRecorder()
	srv.handleKBReviewRadar(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("radar status=%d body=%s", rec.Code, rec.Body.String())
	}
	var radar map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &radar); err != nil {
		t.Fatal(err)
	}
	if _, ok := radar["overdue_count"]; !ok {
		t.Fatalf("missing overdue_count in radar response: %v", radar)
	}

	// 2. Empty doc_ids rejected with 400
	badEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/batch-review", bytes.NewBufferString(`{"doc_ids":[]}`))
	badEmpty.SetPathValue("id", "kb-company")
	recEmpty := httptest.NewRecorder()
	srv.handleBatchReviewKBDocs(recEmpty, badEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty doc_ids, got %d", recEmpty.Code)
	}

	// 3. Over-limit cycle (>1095 days) rejected with 400
	badCycle := httptest.NewRequest(http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/batch-review", bytes.NewBufferString(`{"doc_ids":["doc-1"],"review_cycle_days":2000}`))
	badCycle.SetPathValue("id", "kb-company")
	recCycle := httptest.NewRecorder()
	srv.handleBatchReviewKBDocs(recCycle, badCycle)
	if recCycle.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for review_cycle_days>1095, got %d", recCycle.Code)
	}
}
