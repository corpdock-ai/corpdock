package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWorkspaceBrandingNormalizationAndRBAC(t *testing.T) {
	// Only super_admin may update workspace branding
	for _, role := range []string{"member", "dept_admin"} {
		ok, reqRole, _ := EvaluateRouteRBAC(http.MethodPut, "/api/v1/workspace/branding", RequestPrincipal{UserID: "u1", Role: role})
		if ok || reqRole != "super_admin" {
			t.Fatalf("role %s must be denied on PUT /api/v1/workspace/branding (got ok=%v reqRole=%s)", role, ok, reqRole)
		}
	}
	// GET is allowed for all roles
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/workspace/branding", RequestPrincipal{UserID: "u1", Role: "member"}); !ok {
		t.Fatal("GET /api/v1/workspace/branding should be allowed for members")
	}

	// Normalization safely falls back on invalid accent (prevents CSS injection) and derives monogram
	srv := &Server{}
	req := httptest.NewRequest(http.MethodPut, "/api/v1/workspace/branding", bytes.NewBufferString(`{
		"company_name": "星辰科技 AI 平台",
		"company_short": "",
		"accent_preset": "javascript:alert(1)"
	}`))
	rec := httptest.NewRecorder()
	srv.handleUpdateWorkspaceBranding(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var out WorkspaceBrandingConfig
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if out.AccentPreset != "emerald" || out.AccentHex != "#0D9468" {
		t.Fatalf("expected safe emerald fallback, got %+v", out)
	}
	if out.CompanyShort != "星" {
		t.Fatalf("expected derived monogram '星', got %q", out.CompanyShort)
	}
}
