package api

import (
	"net/http"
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
