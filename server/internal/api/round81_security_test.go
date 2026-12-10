package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResolveManagedDeptScope(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin", DeptChain: []string{"dept-root"}}
	salesAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin", DeptChain: []string{"dept-sales", "dept-root"}}
	finMember := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member", DeptChain: []string{"dept-fin", "dept-root"}}

	// Super admin defaults to dept-root and can target any department(s)
	got, err := resolveManagedDeptScope(superAdmin, nil)
	if err != nil || len(got) != 1 || got[0] != "dept-root" {
		t.Fatalf("super_admin empty scope = (%v, %v), want [dept-root]", got, err)
	}
	got, err = resolveManagedDeptScope(superAdmin, []string{"dept-sales", "dept-fin", "dept-sales"})
	if err != nil || len(got) != 2 {
		t.Fatalf("super_admin deduped scope = (%v, %v), want 2 depts", got, err)
	}

	// Dept admin defaults to own department (NOT dept-root!)
	got, err = resolveManagedDeptScope(salesAdmin, nil)
	if err != nil || len(got) != 1 || got[0] != "dept-sales" {
		t.Fatalf("dept_admin empty scope = (%v, %v), want [dept-sales]", got, err)
	}
	// Dept admin targeting own department is allowed
	got, err = resolveManagedDeptScope(salesAdmin, []string{"dept-sales"})
	if err != nil || len(got) != 1 || got[0] != "dept-sales" {
		t.Fatalf("dept_admin own scope = (%v, %v), want [dept-sales]", got, err)
	}
	// Dept admin targeting sibling department or company-wide dept-root is rejected
	if _, err := resolveManagedDeptScope(salesAdmin, []string{"dept-fin"}); err == nil {
		t.Fatalf("expected dept_admin targeting sibling dept-fin to be blocked")
	}
	if _, err := resolveManagedDeptScope(salesAdmin, []string{"dept-root"}); err == nil {
		t.Fatalf("expected dept_admin targeting company-wide dept-root to be blocked")
	}
	if _, err := resolveManagedDeptScope(salesAdmin, []string{"dept-sales", "dept-fin"}); err == nil {
		t.Fatalf("expected dept_admin mixed scope including sibling dept to be blocked")
	}

	// Member also restricted to own department
	if _, err := resolveManagedDeptScope(finMember, []string{"dept-sales"}); err == nil {
		t.Fatalf("expected member targeting sibling dept-sales to be blocked")
	}
}

func TestHandlePatchSessionBlocksMemberFullAccess(t *testing.T) {
	srv := &Server{} // s.store == nil -> canAccessSession permits, reaching permission_mode guard
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member", DeptChain: []string{"dept-fin", "dept-root"}}

	req := httptest.NewRequest(http.MethodPatch, "/api/v1/sessions/sess-1", strings.NewReader(`{"permission_mode":"full_access"}`))
	req.SetPathValue("id", "sess-1")
	req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, member))
	rr := httptest.NewRecorder()

	srv.handlePatchSession(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when member enables full_access, got %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestHandleImportMemoriesSizeCap(t *testing.T) {
	srv := &Server{}
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}

	oversized := strings.Repeat("这是一条超长的记忆文本测试记录\n", 12000) // > 128 KiB
	payload := `{"raw_text":"` + strings.ReplaceAll(oversized, "\n", `\n`) + `"}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/memories/import", bytes.NewBufferString(payload))
	req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, member))
	rr := httptest.NewRecorder()

	srv.handleImportMemories(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on >128KiB memory import, got %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestHandleCreateEmbedChannelRequiresAgentForDeptAdmin(t *testing.T) {
	srv := &Server{}
	salesAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin", DeptChain: []string{"dept-sales", "dept-root"}}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/embed-channels", strings.NewReader(`{"name":"unscoped-widget"}`))
	req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, salesAdmin))
	rr := httptest.NewRecorder()

	srv.handleCreateEmbedChannel(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when dept_admin creates embed channel without agent_id, got %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestHandleCreateAgentAndKBBlockCrossDeptScope(t *testing.T) {
	srv := &Server{}
	salesAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin", DeptChain: []string{"dept-sales", "dept-root"}}

	reqAgent := httptest.NewRequest(http.MethodPost, "/api/v1/agents", strings.NewReader(`{"name":"CrossDept","allowed_dept_ids":["dept-fin"]}`))
	reqAgent = reqAgent.WithContext(context.WithValue(reqAgent.Context(), principalCtxKey{}, salesAdmin))
	rrAgent := httptest.NewRecorder()
	srv.handleCreateAgent(rrAgent, reqAgent)
	if rrAgent.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when dept_admin creates agent for dept-fin, got %d body=%s", rrAgent.Code, rrAgent.Body.String())
	}

	reqKB := httptest.NewRequest(http.MethodPost, "/api/v1/knowledge-bases", strings.NewReader(`{"name":"CrossKB","allowed_dept_ids":["dept-root"]}`))
	reqKB = reqKB.WithContext(context.WithValue(reqKB.Context(), principalCtxKey{}, salesAdmin))
	rrKB := httptest.NewRecorder()
	srv.handleCreateKB(rrKB, reqKB)
	if rrKB.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when dept_admin creates company-wide dept-root KB, got %d body=%s", rrKB.Code, rrKB.Body.String())
	}

	reqConn := httptest.NewRequest(http.MethodPost, "/api/v1/connectors", strings.NewReader(`{"name":"CrossConn","allowed_dept_ids":["dept-fin"]}`))
	reqConn = reqConn.WithContext(context.WithValue(reqConn.Context(), principalCtxKey{}, salesAdmin))
	rrConn := httptest.NewRecorder()
	srv.handleCreateConnectorV7(rrConn, reqConn)
	if rrConn.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when dept_admin creates connector for dept-fin, got %d body=%s", rrConn.Code, rrConn.Body.String())
	}
}
