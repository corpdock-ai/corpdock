package api

import (
	"net/http"
	"testing"
)

func TestValidateTrafficWeights(t *testing.T) {
	if err := validateTrafficWeights(nil); err == nil {
		t.Fatalf("expected empty weights rejected")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 150, "v2": -50}); err == nil {
		t.Fatalf("expected negative weight rejected even when sum=100")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 60, "v2": 30}); err == nil {
		t.Fatalf("expected sum!=100 rejected")
	}
	if err := validateTrafficWeights(map[string]int{"v1": 80, "v2": 20}); err != nil {
		t.Fatalf("expected valid 80/20 weights accepted, got: %v", err)
	}
}

func TestRuntimesListRBAC(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/runtimes", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on GET /api/v1/runtimes, got allowed=%v req=%s", allowed, req)
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/runtimes", deptAdmin); !allowed {
		t.Fatalf("expected dept_admin allowed on GET /api/v1/runtimes")
	}
}

func TestExtractVersionRuntimeConfig(t *testing.T) {
	// Legacy version manifest without runtime_config returns nil gracefully
	if got := extractVersionRuntimeConfig([]byte(`{"version":"2.0","system_prompt":"hi"}`)); got != nil {
		t.Fatalf("expected nil for legacy manifest without runtime_config, got %+v", got)
	}

	// Valid runtime_config round-trips cleanly
	raw := []byte(`{"version":"2.0","runtime_config":{"max_iterations":24,"approval_policy":"confirm_writes","require_approval_tools":["sandbox_bash"],"compaction_threshold_pct":68,"keep_recent_turns":6,"tool_output_max_chars":12000,"tool_timeout_sec":120,"enable_loop_guard":true,"temperature":0.1,"max_output_tokens":8192}}`)
	rt := extractVersionRuntimeConfig(raw)
	if rt == nil {
		t.Fatal("expected parsed runtime_config, got nil")
	}
	if rt.MaxIterations != 24 || rt.ApprovalPolicy != "confirm_writes" || rt.CompactionThresholdPct != 68 || rt.MaxOutputTokens != 8192 || len(rt.RequireApprovalTools) != 1 {
		t.Fatalf("unexpected parsed runtime_config: %+v", rt)
	}

	// Out-of-bounds values are clamped to safe defaults
	bad := []byte(`{"runtime_config":{"max_iterations":999,"approval_policy":"invalid","compaction_threshold_pct":5,"keep_recent_turns":1,"tool_output_max_chars":10,"tool_timeout_sec":2,"temperature":9.9,"max_output_tokens":100}}`)
	clamped := extractVersionRuntimeConfig(bad)
	if clamped == nil || clamped.MaxIterations != 12 || clamped.ApprovalPolicy != "auto_safe" || clamped.CompactionThresholdPct != 75 || clamped.MaxOutputTokens != 4096 {
		t.Fatalf("expected out-of-bounds values clamped safely, got %+v", clamped)
	}
}
