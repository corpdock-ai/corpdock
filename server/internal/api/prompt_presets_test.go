package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPromptPresetsAndSessionArchiveValidation(t *testing.T) {
	srv := &Server{}

	// 1. Empty title/prompt rejected with 400
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/prompt-presets", bytes.NewBufferString(`{"title":"","prompt":""}`))
	recEmpty := httptest.NewRecorder()
	srv.handleCreatePromptPreset(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty preset, got %d", recEmpty.Code)
	}

	// 2. Non-super_admin cannot publish company-wide preset
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-fin1", Role: "member", DepartmentID: "dept-fin", DeptChain: []string{"dept-fin", "dept-root"},
	})
	reqScope := httptest.NewRequest(http.MethodPost, "/api/v1/prompt-presets", bytes.NewBufferString(`{"title":"全员规范","prompt":"hello","scope":"company"}`)).WithContext(memberCtx)
	recScope := httptest.NewRecorder()
	srv.handleCreatePromptPreset(recScope, reqScope)
	if recScope.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member publishing company-wide preset, got %d", recScope.Code)
	}

	// 3. Member can publish dept-scoped preset cleanly
	reqDept := httptest.NewRequest(http.MethodPost, "/api/v1/prompt-presets", bytes.NewBufferString(`{"title":"财务对账清单","prompt":"请核对以下凭证","scope":"dept"}`)).WithContext(memberCtx)
	recDept := httptest.NewRecorder()
	srv.handleCreatePromptPreset(recDept, reqDept)
	if recDept.Code != http.StatusCreated {
		t.Fatalf("expected 201 for member dept preset, got %d: %s", recDept.Code, recDept.Body.String())
	}

	// 4. Session archive requires non-empty kb_id
	reqArch := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/sess-1/archive-to-kb", bytes.NewBufferString(`{"kb_id":""}`))
	reqArch.SetPathValue("id", "sess-1")
	recArch := httptest.NewRecorder()
	srv.handleArchiveSessionToKB(recArch, reqArch)
	if recArch.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty kb_id on session archive, got %d", recArch.Code)
	}
}
