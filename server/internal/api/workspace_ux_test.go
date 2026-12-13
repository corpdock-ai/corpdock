package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBuildHeuristicAgentDraftMatchesEnterpriseDomains(t *testing.T) {
	kbs := []struct{ ID, Name string }{
		{ID: "kb-general", Name: "公司通用制度与员工手册"},
		{ID: "kb-fin", Name: "财务报销与合规内控库"},
	}
	skills := []struct{ ID, Name string }{
		{ID: "sk-1", Name: "财务报销审核规范"},
		{ID: "sk-2", Name: "季度数据分析报告"},
	}

	fin := buildHeuristicAgentDraft("帮我建一个财务报销审核助手", kbs, skills)
	if !strings.Contains(fin.Name, "财务") {
		t.Fatalf("expected finance name, got %q", fin.Name)
	}
	if len(fin.KBIDs) == 0 || fin.KBIDs[0] != "kb-general" && fin.KBIDs[0] != "kb-fin" {
		t.Fatalf("expected matched KB, got %v", fin.KBIDs)
	}
	if len(fin.StarterPrompts) < 2 {
		t.Fatalf("expected starter prompts, got %v", fin.StarterPrompts)
	}

	sales := buildHeuristicAgentDraft("销售团队合同报价支持助理", kbs, skills)
	if !strings.Contains(sales.Name, "销售") {
		t.Fatalf("expected sales name, got %q", sales.Name)
	}
}

func TestHandleDraftAgentValidationAndHeuristicFallback(t *testing.T) {
	s := &Server{}
	// Too short description -> 400
	req := httptest.NewRequest(http.MethodPost, "/api/v1/agents/draft", strings.NewReader(`{"description":"短"}`))
	rec := httptest.NewRecorder()
	s.handleDraftAgentFromPrompt(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for short description, got %d", rec.Code)
	}

	// Valid description without DB/LLM -> deterministic 200 heuristic draft
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/agents/draft", strings.NewReader(`{"description":"帮HR和行政做员工入职和考勤答疑"}`))
	rec2 := httptest.NewRecorder()
	s.handleDraftAgentFromPrompt(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec2.Code, rec2.Body.String())
	}
	var resp AgentDraftResponse
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if resp.Name == "" || resp.SystemPrompt == "" || resp.Source != "heuristic" {
		t.Fatalf("unexpected draft: %+v", resp)
	}
}

func TestHandleListNotificationsWithoutStoreReturnsEmpty200(t *testing.T) {
	s := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/notifications", nil)
	rec := httptest.NewRecorder()
	s.handleListNotifications(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `"unread_count":0`) {
		t.Fatalf("unexpected body: %s", rec.Body.String())
	}
}

func TestExtractJSONObject(t *testing.T) {
	raw := "```json\n{\"name\":\"助手A\"}\n```"
	got := extractJSONObject(raw)
	if got != `{"name":"助手A"}` {
		t.Fatalf("unexpected extracted json: %q", got)
	}
}
