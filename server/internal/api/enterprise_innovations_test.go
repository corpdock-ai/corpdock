package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
)

func TestEvaluateRouteRBAC_NewEnterpriseRoutes(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "u-admin", Role: "super_admin", DepartmentID: "dept-root", DeptChain: []string{"dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "u-sales", Role: "dept_admin", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}}
	member := RequestPrincipal{UserID: "u-member", Role: "member", DepartmentID: "dept-fin", DeptChain: []string{"dept-fin", "dept-root"}}

	cases := []struct {
		name     string
		method   string
		path     string
		p        RequestPrincipal
		expected bool
	}{
		{"member blocked onboarding pack", http.MethodPost, "/api/v1/users/onboard", member, false},
		{"dept_admin blocked onboarding pack", http.MethodPost, "/api/v1/users/onboard", deptAdmin, false},
		{"super_admin allowed onboarding pack", http.MethodPost, "/api/v1/users/onboard", superAdmin, true},

		{"member blocked model arena", http.MethodPost, "/api/v1/models/compare", member, false},
		{"dept_admin blocked model arena", http.MethodPost, "/api/v1/models/compare", deptAdmin, false},
		{"super_admin allowed model arena", http.MethodPost, "/api/v1/models/compare", superAdmin, true},

		{"member blocked enterprise backup export", http.MethodGet, "/api/v1/enterprise/backup/export", member, false},
		{"dept_admin blocked enterprise backup export", http.MethodGet, "/api/v1/enterprise/backup/export", deptAdmin, false},
		{"super_admin allowed enterprise backup export", http.MethodGet, "/api/v1/enterprise/backup/export", superAdmin, true},

		{"member blocked enterprise backup validate", http.MethodPost, "/api/v1/enterprise/backup/validate", member, false},
		{"dept_admin blocked enterprise backup validate", http.MethodPost, "/api/v1/enterprise/backup/validate", deptAdmin, false},
		{"super_admin allowed enterprise backup validate", http.MethodPost, "/api/v1/enterprise/backup/validate", superAdmin, true},

		{"member blocked enterprise backup import", http.MethodPost, "/api/v1/enterprise/backup/import", member, false},
		{"dept_admin blocked enterprise backup import", http.MethodPost, "/api/v1/enterprise/backup/import", deptAdmin, false},
		{"super_admin allowed enterprise backup import", http.MethodPost, "/api/v1/enterprise/backup/import", superAdmin, true},

		{"member blocked KB auto-tag", http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/doc-1/auto-tag", member, false},
		{"dept_admin allowed KB auto-tag route", http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/doc-1/auto-tag", deptAdmin, true},

		{"member blocked compliance report", http.MethodGet, "/api/v1/security/compliance-report", member, false},
		{"dept_admin allowed compliance report", http.MethodGet, "/api/v1/security/compliance-report", deptAdmin, true},
		{"super_admin allowed compliance report", http.MethodGet, "/api/v1/security/compliance-report", superAdmin, true},

		{"member blocked cross-KB doc move", http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/move", member, false},
		{"dept_admin allowed cross-KB doc move route", http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/move", deptAdmin, true},

		{"member blocked KB doc governance", http.MethodPut, "/api/v1/knowledge-bases/kb-company/documents/doc-1/governance", member, false},
		{"dept_admin allowed KB doc governance route", http.MethodPut, "/api/v1/knowledge-bases/kb-company/documents/doc-1/governance", deptAdmin, true},

		{"member blocked KB online content edit", http.MethodPut, "/api/v1/knowledge-bases/kb-company/documents/doc-1/content", member, false},
		{"dept_admin allowed KB online content edit route", http.MethodPut, "/api/v1/knowledge-bases/kb-company/documents/doc-1/content", deptAdmin, true},

		{"member allowed reading workspace announcement", http.MethodGet, "/api/v1/workspace/announcement", member, true},
		{"member blocked updating workspace announcement", http.MethodPut, "/api/v1/workspace/announcement", member, false},
		{"dept_admin allowed updating workspace announcement", http.MethodPut, "/api/v1/workspace/announcement", deptAdmin, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, _, reason := EvaluateRouteRBAC(tc.method, tc.path, tc.p)
			if got != tc.expected {
				t.Fatalf("EvaluateRouteRBAC(%s %s, role=%s) = %v (reason=%q), want %v",
					tc.method, tc.path, tc.p.Role, got, reason, tc.expected)
			}
		})
	}
}

func TestGenerateStrongTempPassword(t *testing.T) {
	seen := make(map[string]bool, 64)
	for i := 0; i < 64; i++ {
		pw := generateStrongTempPassword(12)
		if len(pw) != 12 {
			t.Fatalf("expected length 12, got %d (%q)", len(pw), pw)
		}
		if seen[pw] {
			t.Fatalf("duplicate random password generated: %q", pw)
		}
		seen[pw] = true
	}
	// Minimum floor enforcement
	if len(generateStrongTempPassword(4)) < 10 {
		t.Fatalf("expected minimum floor length >= 10")
	}
}

func TestCustomDLPConfidentialTermsConcurrent(t *testing.T) {
	terms := []string{"阿波罗计划", "Project-Titan", "核心客户名单"}
	input := "内部机密：阿波罗计划（project-titan）涉及核心客户名单，手机号 13812345678。"

	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			redacted, cnt, _ := gov.RedactSensitiveTextWithTerms(input, terms)
			if cnt < 4 {
				t.Errorf("expected >=4 redactions (3 custom + phone), got %d: %s", cnt, redacted)
			}
			if strings.Contains(strings.ToLower(redacted), "project-titan") || strings.Contains(redacted, "阿波罗计划") {
				t.Errorf("confidential term leaked in redacted output: %s", redacted)
			}
		}()
	}
	wg.Wait()
}

func TestValidateEnterpriseBackup_SecretDetectionAndFormat(t *testing.T) {
	srv := &Server{}
	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-admin", Role: "super_admin", DisplayName: "Leo",
	})
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-member", Role: "member", DisplayName: "小李",
	})

	// 1. Member blocked -> 403
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/enterprise/backup/validate", strings.NewReader(`{}`)).WithContext(memberCtx)
	rec1 := httptest.NewRecorder()
	srv.handleValidateEnterpriseBackup(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member, got %d", rec1.Code)
	}

	// 2. Wrong format -> 400
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/enterprise/backup/validate", strings.NewReader(`{"format":"other-v1"}`)).WithContext(adminCtx)
	rec2 := httptest.NewRecorder()
	srv.handleValidateEnterpriseBackup(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad format, got %d", rec2.Code)
	}

	// 3. Valid zero-secret bundle -> 200 with zero_secret_ok=true
	goodJSON := `{"format":"corpdock-enterprise-config-backup-v1","version":"0.1.122","agents":[{"id":"a1","slug":"s1","name":"测试"}]}`
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/enterprise/backup/validate", strings.NewReader(goodJSON)).WithContext(adminCtx)
	rec3 := httptest.NewRecorder()
	srv.handleValidateEnterpriseBackup(rec3, req3)
	if rec3.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid backup, got %d: %s", rec3.Code, rec3.Body.String())
	}
	var out3 map[string]any
	_ = json.Unmarshal(rec3.Body.Bytes(), &out3)
	if ok, _ := out3["zero_secret_ok"].(bool); !ok {
		t.Fatalf("expected zero_secret_ok=true, got %v", out3)
	}

	// 4. Bundle containing password_hash -> zero_secret_ok=false
	leakyJSON := `{"format":"corpdock-enterprise-config-backup-v1","version":"0.1.122","agents":[{"id":"a1","password_hash":"$2a$10$abc"}]}`
	req4 := httptest.NewRequest(http.MethodPost, "/api/v1/enterprise/backup/validate", strings.NewReader(leakyJSON)).WithContext(adminCtx)
	rec4 := httptest.NewRecorder()
	srv.handleValidateEnterpriseBackup(rec4, req4)
	var out4 map[string]any
	_ = json.Unmarshal(rec4.Body.Bytes(), &out4)
	if ok, _ := out4["zero_secret_ok"].(bool); ok {
		t.Fatalf("expected zero_secret_ok=false when password_hash present, got %v", out4)
	}
}

func TestSecurityComplianceReportHandler(t *testing.T) {
	srv := &Server{}
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-member", Role: "member", DisplayName: "小李",
	})
	req1 := httptest.NewRequest(http.MethodGet, "/api/v1/security/compliance-report", nil).WithContext(memberCtx)
	rec1 := httptest.NewRecorder()
	srv.handleSecurityComplianceReport(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member, got %d", rec1.Code)
	}

	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-admin", Role: "super_admin", DisplayName: "Leo",
	})
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/security/compliance-report", nil).WithContext(adminCtx)
	rec2 := httptest.NewRecorder()
	srv.handleSecurityComplianceReport(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 for super_admin, got %d: %s", rec2.Code, rec2.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rec2.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if score, _ := out["score"].(float64); score < 60 || score > 100 {
		t.Fatalf("expected score in [60,100], got %v", score)
	}
	if md, _ := out["report_markdown"].(string); !strings.Contains(md, "企业 AI 安全与合规自检证明报告") {
		t.Fatalf("missing markdown report title: %q", md)
	}
}

func TestArchiveArtifactToKBValidation(t *testing.T) {
	srv := &Server{}
	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-admin", Role: "super_admin", DisplayName: "Leo",
	})

	// Missing artifact ID -> 400
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/artifacts//archive-to-kb", strings.NewReader(`{"kb_id":"kb-company"}`)).WithContext(adminCtx)
	rec1 := httptest.NewRecorder()
	srv.handleArchiveArtifactToKB(rec1, req1)
	if rec1.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty artifact id, got %d", rec1.Code)
	}

	// Empty kb_id -> 400
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/artifacts/art-1/archive-to-kb", strings.NewReader(`{"kb_id":""}`)).WithContext(adminCtx)
	req2.SetPathValue("id", "art-1")
	rec2 := httptest.NewRecorder()
	srv.handleArchiveArtifactToKB(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty kb_id, got %d", rec2.Code)
	}
}

func TestUpdateDepartmentBudgetValidation(t *testing.T) {
	srv := &Server{}
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-m", Role: "member", DisplayName: "小李",
	})
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/billing/departments/dept-sales/budget", strings.NewReader(`{"per_member_budget_usd":40}`)).WithContext(memberCtx)
	req1.SetPathValue("id", "dept-sales")
	rec1 := httptest.NewRecorder()
	srv.handleUpdateDepartmentBudget(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member, got %d", rec1.Code)
	}

	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "u-admin", Role: "super_admin", DisplayName: "Leo",
	})
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/billing/departments/dept-sales/budget", strings.NewReader(`{"per_member_budget_usd":-10}`)).WithContext(adminCtx)
	req2.SetPathValue("id", "dept-sales")
	rec2 := httptest.NewRecorder()
	srv.handleUpdateDepartmentBudget(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for negative budget, got %d", rec2.Code)
	}

	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/billing/departments/dept-sales/budget", strings.NewReader(`{"per_member_budget_usd":99999}`)).WithContext(adminCtx)
	req3.SetPathValue("id", "dept-sales")
	rec3 := httptest.NewRecorder()
	srv.handleUpdateDepartmentBudget(rec3, req3)
	if rec3.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >10000 budget, got %d", rec3.Code)
	}
}

func TestShareGovernanceRBAC(t *testing.T) {
	srv := &Server{}
	for _, role := range []string{"member", "dept_admin"} {
		p := RequestPrincipal{UserID: "u-1", Role: role, DepartmentID: "dept-sales"}
		ok, reqRole, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/shares/revoke-all", p)
		if ok || reqRole != "super_admin" {
			t.Fatalf("expected role=%s blocked on revoke-all, got ok=%v reqRole=%s", role, ok, reqRole)
		}
		ctx := context.WithValue(context.Background(), principalCtxKey{}, p)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/shares/revoke-all", nil).WithContext(ctx)
		rec := httptest.NewRecorder()
		srv.handleRevokeAllShares(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 handler response for role=%s, got %d", role, rec.Code)
		}
	}
	adminOk, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/shares/revoke-all", RequestPrincipal{UserID: "user-admin", Role: "super_admin"})
	if !adminOk {
		t.Fatal("expected super_admin allowed on /api/v1/shares/revoke-all")
	}
}

func TestMeSummarySelfScoped(t *testing.T) {
	srv := &Server{}
	p := RequestPrincipal{
		UserID: "user-fin", DisplayName: "李四", DepartmentName: "财务与行政部", Role: "member",
		MonthlyBudgetUSD: 25, UsedBudgetUSD: 5,
	}
	ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/me/summary", p)
	if !ok {
		t.Fatal("expected regular member allowed on /api/v1/me/summary")
	}
	ctx := context.WithValue(context.Background(), principalCtxKey{}, p)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me/summary", nil).WithContext(ctx)
	rec := httptest.NewRecorder()
	srv.handleMeSummary(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `"budget_pct":20`) {
		t.Fatalf("expected budget_pct:20 in response, got %s", rec.Body.String())
	}
}

func TestBillingPolicyValidation(t *testing.T) {
	srv := &Server{}
	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-admin", Role: "super_admin", DisplayName: "Leo",
	})
	// Out-of-range threshold -> 400
	req1 := httptest.NewRequest(http.MethodPut, "/api/v1/billing/policy", strings.NewReader(`{"enabled":true,"threshold_pct":10,"fallback_model_id":"mdl-1"}`)).WithContext(adminCtx)
	rec1 := httptest.NewRecorder()
	srv.handleUpdateBillingPolicy(rec1, req1)
	if rec1.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for threshold<50, got %d", rec1.Code)
	}
	// Enabled without fallback model -> 400
	req2 := httptest.NewRequest(http.MethodPut, "/api/v1/billing/policy", strings.NewReader(`{"enabled":true,"threshold_pct":80,"fallback_model_id":""}`)).WithContext(adminCtx)
	rec2 := httptest.NewRecorder()
	srv.handleUpdateBillingPolicy(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for missing fallback model, got %d", rec2.Code)
	}
	// Valid disabled policy -> 200
	req3 := httptest.NewRequest(http.MethodPut, "/api/v1/billing/policy", strings.NewReader(`{"enabled":false,"threshold_pct":80,"fallback_model_id":""}`)).WithContext(adminCtx)
	rec3 := httptest.NewRecorder()
	srv.handleUpdateBillingPolicy(rec3, req3)
	if rec3.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid policy, got %d", rec3.Code)
	}
}
