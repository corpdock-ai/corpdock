package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEnterpriseInnovationsRBACGuards(t *testing.T) {
	member := RequestPrincipal{UserID: "u-mem", Role: "member", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "u-mgr", Role: "dept_admin", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}}

	// Member must be blocked from executive summary, knowledge gaps, and installing starter packs
	for _, tc := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/enterprise/executive-summary"},
		{http.MethodGet, "/api/v1/knowledge-bases/gaps"},
		{http.MethodPost, "/api/v1/portal/starter-packs/hr-admin/install"},
	} {
		if allowed, _, _ := EvaluateRouteRBAC(tc.method, tc.path, member); allowed {
			t.Fatalf("expected member blocked on %s %s", tc.method, tc.path)
		}
		if allowed, _, _ := EvaluateRouteRBAC(tc.method, tc.path, deptAdmin); !allowed {
			t.Fatalf("expected dept_admin allowed on %s %s", tc.method, tc.path)
		}
	}
}

func TestHandleStarterPacksListAndExecutiveSummaryNoStore(t *testing.T) {
	s := &Server{}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/portal/starter-packs", nil)
	rec := httptest.NewRecorder()
	s.handleListStarterPacks(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var packResp struct {
		Items []StarterPackSpec `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &packResp); err != nil || len(packResp.Items) != 4 {
		t.Fatalf("expected 4 curated enterprise starter packs, got %d (err=%v)", len(packResp.Items), err)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/enterprise/executive-summary", nil)
	rec2 := httptest.NewRecorder()
	s.handleExecutiveSummary(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 for executive summary, got %d", rec2.Code)
	}

	req3 := httptest.NewRequest(http.MethodGet, "/api/v1/knowledge-bases/gaps", nil)
	rec3 := httptest.NewRecorder()
	s.handleKnowledgeGaps(rec3, req3)
	if rec3.Code != http.StatusOK {
		t.Fatalf("expected 200 for knowledge gaps, got %d", rec3.Code)
	}
}

func TestDispatchAgentAnnouncementDryRunAndRBAC(t *testing.T) {
	srv := &Server{}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/agents/agent-1/dispatch", RequestPrincipal{Role: "member"}); allowed {
		t.Fatalf("expected member blocked on POST /api/v1/agents/{id}/dispatch")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/agents/agent-1/dispatch", RequestPrincipal{Role: "dept_admin"}); !allowed {
		t.Fatalf("expected dept_admin allowed on POST /api/v1/agents/{id}/dispatch")
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/agents/agent-demo/dispatch",
		strings.NewReader(`{"channels":["feishu","dingtalk","wecom"],"custom_note":"欢迎全员试用","dry_run":true}`))
	req.SetPathValue("id", "agent-demo")
	w := httptest.NewRecorder()
	srv.handleDispatchAgentAnnouncement(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
	}
	body := w.Body.String()
	if !strings.Contains(body, "飞书") || !strings.Contains(body, "钉钉") || !strings.Contains(body, "企业微信") || !strings.Contains(body, "欢迎全员试用") {
		t.Fatalf("unexpected dispatch payload: %s", body)
	}
}

func TestOffboardUserGuards(t *testing.T) {
	srv := &Server{}
	// Member & dept_admin blocked on POST /api/v1/users/{id}/offboard (super_admin only)
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/users/u-1/offboard", RequestPrincipal{Role: "member"}); allowed {
		t.Fatalf("expected member blocked on offboard")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/users/u-1/offboard", RequestPrincipal{Role: "dept_admin"}); allowed {
		t.Fatalf("expected dept_admin blocked on offboard")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/users/u-1/offboard", RequestPrincipal{Role: "super_admin"}); !allowed {
		t.Fatalf("expected super_admin allowed on offboard")
	}
	// Self/user-admin offboard must return 400
	req := httptest.NewRequest(http.MethodPost, "/api/v1/users/user-admin/offboard", strings.NewReader(`{}`))
	req.SetPathValue("id", "user-admin")
	w := httptest.NewRecorder()
	srv.handleOffboardUserHandover(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for user-admin self-offboard, got %d", w.Code)
	}
}

func TestExecutiveReportPushRBACAndDryRun(t *testing.T) {
	srv := &Server{}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/enterprise/executive-report/push", RequestPrincipal{Role: "member"}); allowed {
		t.Fatalf("expected member blocked on executive report push")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/enterprise/executive-report/push", RequestPrincipal{Role: "dept_admin"}); !allowed {
		t.Fatalf("expected dept_admin allowed on executive report push")
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/enterprise/executive-report/push", strings.NewReader(`{"dry_run":true}`))
	w := httptest.NewRecorder()
	srv.handlePushExecutiveReport(w, req)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "企坞（CorpDock）企业 AI 经营简报") {
		t.Fatalf("expected 200 with report markdown, got %d: %s", w.Code, w.Body.String())
	}
}

func TestNormalizeDocStemAndKBHealth(t *testing.T) {
	if got := normalizeDocStem("2026差旅报销制度_v2_终版.pdf"); got != "2026差旅报销制度" {
		t.Fatalf("unexpected normalized stem: %q", got)
	}
	if got := normalizeDocStem("采购规范 (1).docx"); got != "采购规范" {
		t.Fatalf("unexpected normalized stem: %q", got)
	}
	srv := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/knowledge-bases/kb-demo/health", nil)
	req.SetPathValue("id", "kb-demo")
	w := httptest.NewRecorder()
	srv.handleKBHealthDiagnostics(w, req)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "health_score") {
		t.Fatalf("expected 200 health JSON, got %d: %s", w.Code, w.Body.String())
	}
}

func TestWorkspaceAnnouncementRBAC(t *testing.T) {
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/workspace/announcement", RequestPrincipal{Role: "member"}); allowed {
		t.Fatalf("expected member blocked on PUT /api/v1/workspace/announcement")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/workspace/announcement", RequestPrincipal{Role: "dept_admin"}); !allowed {
		t.Fatalf("expected dept_admin allowed on PUT /api/v1/workspace/announcement")
	}
	srv := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/workspace/announcement", nil)
	w := httptest.NewRecorder()
	srv.handleGetWorkspaceAnnouncement(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for GET announcement, got %d", w.Code)
	}
}
