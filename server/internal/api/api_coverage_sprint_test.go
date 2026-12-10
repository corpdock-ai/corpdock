package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestWorkBuddyAndGatewayPureHelpers(t *testing.T) {
	// buildGatewayPreview across all auth types
	for _, tc := range []struct {
		auth string
		want string
	}{
		{"api_key", "header_api_key"},
		{"oauth2_code", "oauth2_bearer"},
		{"mcp_oauth21", "mcp_oauth21_auto"},
		{"self_app", "enterprise_oidc_exchange"},
		{"none", "none"},
	} {
		g := buildGatewayPreview("enterprise_erp", "https://erp.example.com/mcp", tc.auth)
		if g["injector_type"] != tc.want || g["upstream_host"] != "erp.example.com" {
			t.Fatalf("buildGatewayPreview(%s) = %+v", tc.auth, g)
		}
	}

	// maskJSONObjectValues
	masked := maskJSONObjectValues(json.RawMessage(`{"api_key":"secret123","empty":"","num":42}`))
	if strings.Contains(string(masked), "secret123") || !strings.Contains(string(masked), "********") {
		t.Fatalf("maskJSONObjectValues leaked secret: %s", string(masked))
	}
	if string(maskJSONObjectValues(nil)) != "{}" {
		t.Fatalf("expected {} for nil json")
	}

	// maskWebhookTargetsJSON
	whMasked := maskWebhookTargetsJSON(json.RawMessage(`[{"url":"https://a.example","secret":"topsecret"}]`))
	if strings.Contains(string(whMasked), "topsecret") || !strings.Contains(string(whMasked), "********") {
		t.Fatalf("maskWebhookTargetsJSON leaked secret: %s", string(whMasked))
	}

	// maskEmbedToken
	if got := maskEmbedToken("short"); got != "********" {
		t.Fatalf("short token mask = %q", got)
	}
	if got := maskEmbedToken("em_1234567890abcdef"); !strings.HasPrefix(got, "em_123") || !strings.HasSuffix(got, "cdef") {
		t.Fatalf("long token mask = %q", got)
	}

	// nonNilSlice & defaultJSONObj
	if got := nonNilSlice(nil); got == nil || len(got) != 0 {
		t.Fatalf("nonNilSlice(nil) should return empty non-nil slice")
	}
	if defaultJSONObj(nil) != "{}" || defaultJSONObj(json.RawMessage("null")) != "{}" {
		t.Fatalf("defaultJSONObj failed")
	}
	if defaultJSONObj(json.RawMessage(`{"a":1}`)) != `{"a":1}` {
		t.Fatalf("defaultJSONObj altered valid json")
	}
}

func TestWithCORSHeadersAndPreflight(t *testing.T) {
	called := false
	h := withCORS(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))

	// OPTIONS preflight returns 204 without calling next
	reqOpt := httptest.NewRequest(http.MethodOptions, "/api/v1/health", nil)
	rrOpt := httptest.NewRecorder()
	h.ServeHTTP(rrOpt, reqOpt)
	if rrOpt.Code != http.StatusNoContent || called {
		t.Fatalf("OPTIONS preflight failed: code=%d called=%v", rrOpt.Code, called)
	}
	if rrOpt.Header().Get("X-Content-Type-Options") != "nosniff" || rrOpt.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("missing OWASP security headers: %+v", rrOpt.Header())
	}

	// Embed path must NOT emit X-Frame-Options: SAMEORIGIN so customer websites can embed iframe
	reqEmb := httptest.NewRequest(http.MethodGet, "/api/v1/embed/emb-1/config", nil)
	rrEmb := httptest.NewRecorder()
	h.ServeHTTP(rrEmb, reqEmb)
	if !called || rrEmb.Header().Get("X-Frame-Options") != "" {
		t.Fatalf("embed path should omit X-Frame-Options, got %q", rrEmb.Header().Get("X-Frame-Options"))
	}
}

func TestHealthAndDriversHandlers(t *testing.T) {
	reg := core.NewRegistry()
	srv := &Server{registry: reg}

	// Health with nil store & empty registry degrades cleanly without panic
	rrH := httptest.NewRecorder()
	srv.handleHealth(rrH, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if rrH.Code != http.StatusOK || !strings.Contains(rrH.Body.String(), `"database":"disconnected"`) {
		t.Fatalf("unexpected health response: code=%d body=%s", rrH.Code, rrH.Body.String())
	}

	// Drivers summary returns deterministic architecture envelope
	rrD := httptest.NewRecorder()
	srv.handleDrivers(rrD, httptest.NewRequest(http.MethodGet, "/api/v1/drivers", nil))
	if rrD.Code != http.StatusOK || !strings.Contains(rrD.Body.String(), `"brain-outside-sandbox"`) {
		t.Fatalf("unexpected drivers response: code=%d body=%s", rrD.Code, rrD.Body.String())
	}
}

func TestCanAccessSessionAndWikiNilStoreSafe(t *testing.T) {
	srv := &Server{}
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}
	ctx := context.WithValue(context.Background(), principalCtxKey{}, member)
	if !srv.canAccessSession(ctx, "sess-new") {
		t.Fatalf("nil-store canAccessSession should return true")
	}
	if !srv.canAccessWikiSpace(ctx, "wiki-1") {
		t.Fatalf("nil-store canAccessWikiSpace should return true")
	}
}
