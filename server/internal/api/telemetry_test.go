package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSystemTelemetryEndpointAndRBAC(t *testing.T) {
	if ok, reqRole, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/telemetry", RequestPrincipal{UserID: "u1", Role: "member"}); ok || reqRole != "dept_admin" {
		t.Fatalf("member must be blocked on /api/v1/system/telemetry (got ok=%v reqRole=%s)", ok, reqRole)
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/telemetry", RequestPrincipal{UserID: "u2", Role: "dept_admin"}); !ok {
		t.Fatal("dept_admin should be allowed on /api/v1/system/telemetry")
	}

	srv := &Server{httpMetrics: newHTTPMetricsCollector()}
	srv.httpMetrics.requests2xx.Add(42)
	srv.httpMetrics.durationMicrosTotal.Add(420000)
	srv.httpMetrics.durationCount.Add(42)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/system/telemetry", nil)
	rec := httptest.NewRecorder()
	srv.handleSystemTelemetry(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	httpObj, _ := out["http"].(map[string]any)
	if httpObj == nil || httpObj["total_requests"].(float64) != 42 {
		t.Fatalf("unexpected http telemetry payload: %+v", out["http"])
	}
	if _, ok := out["runtime"].(map[string]any); !ok {
		t.Fatal("missing runtime section in telemetry payload")
	}
}
