package api

import (
	"net/http"
	"testing"
)

func TestEvaluateRouteRBACComprehensiveMatrix(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "u-admin", Role: "super_admin", DepartmentID: "dept-root", DeptChain: []string{"dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "u-sales", Role: "dept_admin", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}}
	member := RequestPrincipal{UserID: "u-fin", Role: "member", DepartmentID: "dept-fin", DeptChain: []string{"dept-fin", "dept-root"}}

	matrix := []struct {
		method         string
		path           string
		allowAdmin     bool
		allowDeptAdmin bool
		allowMember    bool
	}{
		// Public endpoints
		{http.MethodGet, "/api/v1/health", true, true, true},
		{http.MethodGet, "/api/v1/workspace/branding", true, true, true},
		{http.MethodPost, "/api/v1/auth/login", true, true, true},

		// Super-admin-only governance & security controls
		{http.MethodPut, "/api/v1/workspace/branding", true, false, false},
		{http.MethodPut, "/api/v1/workspace/announcement", true, true, false},
		{http.MethodPost, "/api/v1/users/batch-transfer", true, false, false},
		{http.MethodPost, "/api/v1/users/user-sales1/revoke-sessions", true, false, false},
		{http.MethodPost, "/api/v1/users/onboard", true, false, false},
		{http.MethodPut, "/api/v1/approvals/policy", true, false, false},
		{http.MethodPost, "/api/v1/channels/feishu/longconn/start", true, false, false},
		{http.MethodPost, "/api/v1/channels/broadcast", true, false, false},
		{http.MethodGet, "/api/v1/channels/longconn/status", true, true, false},
		{http.MethodGet, "/api/v1/credentials", true, false, false},
		{http.MethodGet, "/api/v1/storage/objects", true, false, false},
		{http.MethodGet, "/api/v1/enterprise/backup/export", true, false, false},
		{http.MethodPost, "/api/v1/enterprise/backup/import", true, false, false},
		{http.MethodPost, "/api/v1/shares/revoke-all", true, false, false},
		{http.MethodPost, "/api/v1/skills/sk-1/override-risk", true, false, false},
		{http.MethodPost, "/api/v1/skills/rescan-all", true, false, false},
		{http.MethodGet, "/api/v1/system/config-snapshot", true, false, false},
		{http.MethodPut, "/api/v1/billing/policy", true, false, false},
		{http.MethodPost, "/api/v1/models/compare", true, false, false},

		// Dept-admin+ governance controls (blocked for member, allowed for dept_admin & super_admin)
		{http.MethodGet, "/api/v1/enterprise/executive-summary", true, true, false},
		{http.MethodGet, "/api/v1/enterprise/readiness-brief", true, true, false},
		{http.MethodGet, "/api/v1/system/telemetry", true, true, false},
		{http.MethodGet, "/api/v1/audit/anomalies", true, true, false},
		{http.MethodGet, "/api/v1/audit/retention-summary", true, true, false},
		{http.MethodGet, "/api/v1/approvals/policy", true, true, false},
		{http.MethodGet, "/api/v1/approvals/export", true, true, false},
		{http.MethodPost, "/api/v1/approvals/batch-decide", true, true, false},
		{http.MethodPost, "/api/v1/connectors/health-sweep", true, true, false},
		{http.MethodGet, "/api/v1/models/health-summary", true, true, false},
		{http.MethodGet, "/api/v1/knowledge-bases/permission-matrix", true, true, false},
		{http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/batch-review", true, true, false},
		{http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/doc-1/refresh-url", true, true, false},
		{http.MethodPost, "/api/v1/knowledge-bases/kb-company/documents/doc-1/revisions/rev-1/rollback", true, true, false},
		{http.MethodGet, "/api/v1/security/compliance-report", true, true, false},

		// All-employee self-service & daily workspace routes
		{http.MethodGet, "/api/v1/me/summary", true, true, true},
		{http.MethodGet, "/api/v1/me/usage-summary", true, true, true},
		{http.MethodPost, "/api/v1/me/quota-request", true, true, true},
		{http.MethodPost, "/api/v1/auth/revoke-my-sessions", true, true, true},
		{http.MethodGet, "/api/v1/search/global", true, true, true},
		{http.MethodGet, "/api/v1/knowledge-bases/review-radar", true, true, true},
		{http.MethodGet, "/api/v1/automations/health", true, true, true},
	}

	for _, tc := range matrix {
		aOK, _, _ := EvaluateRouteRBAC(tc.method, tc.path, superAdmin)
		dOK, _, _ := EvaluateRouteRBAC(tc.method, tc.path, deptAdmin)
		mOK, _, _ := EvaluateRouteRBAC(tc.method, tc.path, member)
		if aOK != tc.allowAdmin || dOK != tc.allowDeptAdmin || mOK != tc.allowMember {
			t.Errorf("%s %s: got (admin=%v, dept=%v, member=%v), want (%v, %v, %v)",
				tc.method, tc.path, aOK, dOK, mOK, tc.allowAdmin, tc.allowDeptAdmin, tc.allowMember)
		}
	}
}
