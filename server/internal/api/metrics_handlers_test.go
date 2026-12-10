package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestPrometheusMetricsEndpointAndMiddleware(t *testing.T) {
	s := &Server{
		runHub:      drivers.NewRunHub(),
		imManager:   drivers.NewIMManager(),
		httpMetrics: newHTTPMetricsCollector(),
	}
	s.imManager.CheckAndMarkEvent("feishu", "evt-1")
	s.imManager.CheckAndMarkEvent("feishu", "evt-1") // increments dedup_dropped=1

	h := s.withRequestMetrics(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" {
			s.handlePrometheusMetrics(w, r)
			return
		}
		if r.URL.Path == "/err" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))

	// Generate one 200 and one 400 request
	rec1 := httptest.NewRecorder()
	h.ServeHTTP(rec1, httptest.NewRequest(http.MethodGet, "/ok", nil))
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/err", nil))

	// Scrape /metrics
	recM := httptest.NewRecorder()
	h.ServeHTTP(recM, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if recM.Code != http.StatusOK {
		t.Fatalf("expected 200 on /metrics, got %d", recM.Code)
	}
	if ct := recM.Header().Get("Content-Type"); !strings.Contains(ct, "text/plain") {
		t.Fatalf("unexpected content-type: %s", ct)
	}
	body := recM.Body.String()
	for _, want := range []string{
		"corpdock_build_info{version=",
		"corpdock_go_goroutines ",
		`corpdock_http_requests_total{status_class="2xx"} 1`,
		`corpdock_http_requests_total{status_class="4xx"} 1`,
		`corpdock_im_events_total{platform="feishu",kind="dedup_dropped"} 1`,
		"corpdock_active_agent_runs 0",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("missing expected metric line %q in body:\n%s", want, body)
		}
	}
}

func TestRBACMetricsAccess(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-lead1", Role: "dept_admin"}
	if ok, reqRole, _ := EvaluateRouteRBAC(http.MethodGet, "/metrics", member); ok || reqRole != "dept_admin" {
		t.Fatalf("member must be denied /metrics, got ok=%v req=%s", ok, reqRole)
	}
	if ok, reqRole, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/metrics", member); ok || reqRole != "dept_admin" {
		t.Fatalf("member must be denied /api/v1/system/metrics, got ok=%v req=%s", ok, reqRole)
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/metrics", deptAdmin); !ok {
		t.Fatalf("dept_admin must be allowed /metrics")
	}
}
