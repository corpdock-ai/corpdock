package api

import (
	"net/http"
	"testing"
)

func TestSummarizeSkillRescanAndRBAC(t *testing.T) {
	items := []skillRescanItem{
		{ID: "s1", Status: "builtin_exempt", HighFindings: 0},
		{ID: "s2", Status: "passed", HighFindings: 0},
		{ID: "s3", Status: "blocked", HighFindings: 2},
		{ID: "s4", Status: "passed", HighFindings: 0},
	}
	passed, exempt, blocked, high := summarizeSkillRescan(items)
	if passed != 2 || exempt != 1 || blocked != 1 || high != 2 {
		t.Fatalf("unexpected rescan summary: passed=%d exempt=%d blocked=%d high=%d", passed, exempt, blocked, high)
	}

	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/rescan-all", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied POST /api/v1/skills/rescan-all")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/rescan-all", RequestPrincipal{Role: "dept_admin"}); ok {
		t.Fatalf("dept_admin must be denied POST /api/v1/skills/rescan-all")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/skills/rescan-all", RequestPrincipal{Role: "super_admin"}); !ok {
		t.Fatalf("super_admin must be allowed POST /api/v1/skills/rescan-all")
	}
}
