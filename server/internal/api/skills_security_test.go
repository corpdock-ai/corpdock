package api

import (
	"net/http"
	"testing"
)

func TestSkillsRouteRBACHardening(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}

	// override-risk must be strictly super_admin only
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/skill-evil/override-risk", member); allowed || req != "super_admin" {
		t.Fatalf("expected member blocked on override-risk with super_admin, got allowed=%v req=%s", allowed, req)
	}
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/skill-evil/override-risk", deptAdmin); allowed || req != "super_admin" {
		t.Fatalf("expected dept_admin blocked on override-risk with super_admin, got allowed=%v req=%s", allowed, req)
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/skill-evil/override-risk", superAdmin); !allowed {
		t.Fatalf("expected super_admin allowed on override-risk")
	}

	// GET /api/v1/skills/stats must require dept_admin or super_admin
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/skills/stats", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on skills/stats with dept_admin, got allowed=%v req=%s", allowed, req)
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/skills/stats", deptAdmin); !allowed {
		t.Fatalf("expected dept_admin allowed on skills/stats")
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/skills/stats", superAdmin); !allowed {
		t.Fatalf("expected super_admin allowed on skills/stats")
	}
}

func TestCanAccessSkillPrincipal(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin"}
	sales := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", DeptChain: []string{"dept-sales", "dept-root"}, Role: "dept_admin"}
	fin := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", DeptChain: []string{"dept-fin", "dept-root"}, Role: "member"}

	// Company-wide dept-root skill
	if !canAccessSkillPrincipal(sales, []string{"dept-root"}, nil) {
		t.Fatalf("expected dept-root skill visible to sales")
	}
	// Finance-only skill
	if canAccessSkillPrincipal(sales, []string{"dept-fin"}, nil) {
		t.Fatalf("expected finance-only skill blocked for sales")
	}
	if !canAccessSkillPrincipal(fin, []string{"dept-fin"}, nil) {
		t.Fatalf("expected finance-only skill visible to finance")
	}
	if !canAccessSkillPrincipal(superAdmin, []string{"dept-fin"}, nil) {
		t.Fatalf("expected super_admin able to access finance-only skill")
	}
	// Explicit user whitelist override
	if !canAccessSkillPrincipal(sales, []string{"dept-fin"}, []string{"user-sales1"}) {
		t.Fatalf("expected explicitly whitelisted user able to access skill")
	}
}

func TestSanitizeDownloadFilename(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"excel-report-v1.0.0", "excel-report-v1.0.0"},
		{"evil\"\r\nSet-Cookie: a=b", "evil---Set-Cookie--a-b"},
		{"../../etc/passwd", "etc-passwd"},
		{"   ...   ", "skill"},
	}
	for _, tc := range cases {
		if got := sanitizeDownloadFilename(tc.in); got != tc.want {
			t.Fatalf("sanitizeDownloadFilename(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
