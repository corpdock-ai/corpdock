package api

import (
	"net/http"
	"testing"
)

func TestComputeEnterpriseReadinessBriefAndRBAC(t *testing.T) {
	score, grade, pillars, recs := computeEnterpriseReadinessBrief(readinessInputs{
		ActiveUsers:      12,
		Departments:      4,
		ChatModels:       2,
		EmbedModels:      1,
		KBs:              3,
		TotalChunks:      50,
		EmbeddedChunks:   50,
		ConfiguredIMs:    2,
		DLPEnabled:       true,
		CustomDLPTerms:   5,
		CredentialsCount: 2,
		AuditLogs30d:     120,
		EnabledTasks:     2,
	})
	if score != 100 || grade != "A+" || len(pillars) != 6 || len(recs) != 0 {
		t.Fatalf("expected 100/A+/6 pillars/0 recs, got score=%d grade=%s pillars=%d recs=%v", score, grade, len(pillars), recs)
	}

	scoreLow, gradeLow, _, recsLow := computeEnterpriseReadinessBrief(readinessInputs{
		ActiveUsers: 1,
		Departments: 1,
		ChatModels:  1,
	})
	if scoreLow >= 80 || gradeLow == "A+" || len(recsLow) == 0 {
		t.Fatalf("partial setup should have recommendations and lower score, got score=%d grade=%s recs=%v", scoreLow, gradeLow, recsLow)
	}

	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/enterprise/readiness-brief", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied GET /api/v1/enterprise/readiness-brief")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/enterprise/readiness-brief", RequestPrincipal{Role: "dept_admin"}); !ok {
		t.Fatalf("dept_admin must be allowed GET /api/v1/enterprise/readiness-brief")
	}
}
