package api

import "testing"

func TestEvaluateRouteRBACMatrix(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", Role: "super_admin", DeptChain: []string{"dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", Role: "dept_admin", DeptChain: []string{"dept-sales", "dept-root"}}
	member := RequestPrincipal{UserID: "user-fin1", Role: "member", DeptChain: []string{"dept-fin", "dept-root"}}

	cases := []struct {
		method    string
		path      string
		principal RequestPrincipal
		wantOK    bool
	}{
		// Public endpoints always open
		{"GET", "/api/v1/health", member, true},
		{"POST", "/api/v1/auth/login", member, true},
		{"POST", "/api/v1/channels/feishu/webhook", member, true},

		// Normal employee workspace flows must stay ALLOWED
		{"POST", "/api/v1/chat/stream", member, true},
		{"GET", "/api/v1/sessions", member, true},
		{"GET", "/api/v1/knowledge-bases", member, true},
		{"GET", "/api/v1/wikis", member, true},
		{"GET", "/api/v1/agents", member, true},
		{"GET", "/api/v1/search/global", member, true},
		{"POST", "/api/v1/memories", member, true},
		{"DELETE", "/api/v1/memories/mem-1", member, true},

		// Privilege escalation attempts by regular member -> STRICT 403
		{"PATCH", "/api/v1/users/user-admin", member, false},
		{"POST", "/api/v1/users", member, false},
		{"POST", "/api/v1/models", member, false},
		{"GET", "/api/v1/credentials", member, false},
		{"POST", "/api/v1/credentials/cred-1/rotate", member, false},
		{"POST", "/api/v1/billing/recharge", member, false},
		{"GET", "/api/v1/billing/summary", member, false},
		{"GET", "/api/v1/audit/logs", member, false},
		{"PUT", "/api/v1/security/settings", member, false},
		{"POST", "/api/v1/approvals/appr-1/decision", member, false},
		{"POST", "/api/v1/agents", member, false},
		{"DELETE", "/api/v1/knowledge-bases/kb-company", member, false},
		{"PUT", "/api/v1/knowledge-bases/kb-company/images/chk-1", member, false},
		{"POST", "/api/v1/knowledge-bases/kb-company/documents/doc-1/chunks", member, false},
		{"POST", "/api/v1/datasources", member, false},
		{"POST", "/api/v1/evals/suites/evals-1/run", member, false},
		{"POST", "/api/v1/parser/test", member, false},
		{"PUT", "/api/v1/parser/engines", member, false},
		{"GET", "/api/v1/benchmarks/runs", member, false},
		{"POST", "/api/v1/benchmarks/run-batch", member, false},

		// Dept admin can manage operational items, view audit/billing, approve HITL, but CANNOT escalate users/models/vault/billing recharge
		{"POST", "/api/v1/agents", deptAdmin, true},
		{"PUT", "/api/v1/knowledge-bases/kb-sales/images/chk-1", deptAdmin, true},
		{"POST", "/api/v1/knowledge-bases/kb-sales/documents/doc-1/chunks", deptAdmin, true},
		{"POST", "/api/v1/approvals/appr-1/decision", deptAdmin, true},
		{"GET", "/api/v1/audit/logs", deptAdmin, true},
		{"POST", "/api/v1/evals/suites/evals-1/run", deptAdmin, true},
		{"GET", "/api/v1/benchmarks/runs", deptAdmin, true},
		{"POST", "/api/v1/benchmarks/run-batch", deptAdmin, true},
		{"POST", "/api/v1/parser/test", deptAdmin, false},
		{"PATCH", "/api/v1/users/user-admin", deptAdmin, false},
		{"POST", "/api/v1/models", deptAdmin, false},
		{"POST", "/api/v1/billing/recharge", deptAdmin, false},
		{"GET", "/api/v1/credentials", deptAdmin, false},

		// Super admin can do everything
		{"PATCH", "/api/v1/users/user-fin1", superAdmin, true},
		{"POST", "/api/v1/models", superAdmin, true},
		{"POST", "/api/v1/billing/recharge", superAdmin, true},
		{"GET", "/api/v1/credentials", superAdmin, true},
		{"POST", "/api/v1/parser/test", superAdmin, true},
		{"POST", "/api/v1/benchmarks/run-batch", superAdmin, true},
	}

	for _, tc := range cases {
		ok, reqRole, reason := EvaluateRouteRBAC(tc.method, tc.path, tc.principal)
		if ok != tc.wantOK {
			t.Errorf("RBAC(%s %s, role=%s): got allowed=%v (reqRole=%s, reason=%s), want %v",
				tc.method, tc.path, tc.principal.Role, ok, reqRole, reason, tc.wantOK)
		}
	}
}
