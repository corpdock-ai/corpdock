package api

import (
	"net/http"
	"testing"
)

func TestSummarizeConnectorSweepAndRBAC(t *testing.T) {
	items := []connectorSweepResult{
		{ID: "c1", Name: "ERP", OK: true, ToolCount: 5, LatencyMs: 40},
		{ID: "c2", Name: "CRM", OK: false, Error: "timeout", LatencyMs: 4000},
		{ID: "c3", Name: "HR", OK: true, ToolCount: 3, LatencyMs: 110},
	}
	h, d, avg := summarizeConnectorSweep(items)
	if h != 2 || d != 1 || avg != (40+4000+110)/3 {
		t.Fatalf("unexpected sweep summary: h=%d d=%d avg=%d", h, d, avg)
	}

	h0, d0, avg0 := summarizeConnectorSweep(nil)
	if h0 != 0 || d0 != 0 || avg0 != 0 {
		t.Fatalf("empty sweep should yield zeros, got %d/%d/%d", h0, d0, avg0)
	}

	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/connectors/health-sweep", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied POST /api/v1/connectors/health-sweep")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/connectors/health-sweep", RequestPrincipal{Role: "dept_admin"}); !ok {
		t.Fatalf("dept_admin must be allowed POST /api/v1/connectors/health-sweep")
	}
}
