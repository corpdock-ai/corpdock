package api

import (
	"net/http"
	"testing"
)

func TestEvaluateModelPoolReadinessAndRBAC(t *testing.T) {
	full := evaluateModelPoolReadiness(2, 1, 1, 1)
	if !full.HasFailoverBackup || full.ReadinessScore != 100 {
		t.Fatalf("expected 100 readiness with failover backup, got %+v", full)
	}

	single := evaluateModelPoolReadiness(1, 1, 0, 0)
	if single.HasFailoverBackup || single.ReadinessScore != 65 {
		t.Fatalf("expected 65 readiness without failover, got %+v", single)
	}

	empty := evaluateModelPoolReadiness(0, 0, 0, 0)
	if empty.ReadinessScore != 0 {
		t.Fatalf("expected 0 readiness for empty pool, got %+v", empty)
	}

	if !isChatModelType("chat") || !isChatModelType("") || isChatModelType("audio") || isChatModelType("asr") || isChatModelType("embedding") || isChatModelType("vlm") {
		t.Fatalf("isChatModelType misclassified audio/asr/embedding/vlm types")
	}

	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/models/health-summary", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied GET /api/v1/models/health-summary")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/models/health-summary", RequestPrincipal{Role: "dept_admin"}); !ok {
		t.Fatalf("dept_admin must be allowed GET /api/v1/models/health-summary")
	}
}
