package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestExtractClientIP_AndEmbedRateLimiterAcrossPorts(t *testing.T) {
	// Two requests from same IP with different ephemeral ports MUST normalize to same IP
	r1 := httptest.NewRequest(http.MethodPost, "/api/v1/embed/em-1/chat", nil)
	r1.RemoteAddr = "198.51.100.7:51001"
	r2 := httptest.NewRequest(http.MethodPost, "/api/v1/embed/em-1/chat", nil)
	r2.RemoteAddr = "198.51.100.7:51002"
	if extractClientIP(r1) != "198.51.100.7" || extractClientIP(r2) != "198.51.100.7" {
		t.Fatalf("expected clean IP without port: r1=%q r2=%q", extractClientIP(r1), extractClientIP(r2))
	}

	t.Setenv("CORPDOCK_TRUSTED_PROXIES", "172.18.0.0/24")
	// X-Forwarded-For takes priority behind reverse proxy
	r3 := httptest.NewRequest(http.MethodPost, "/api/v1/embed/em-1/chat", nil)
	r3.RemoteAddr = "172.18.0.5:42000"
	r3.Header.Set("X-Forwarded-For", "203.0.113.9, 172.18.0.5")
	if got := extractClientIP(r3); got != "203.0.113.9" {
		t.Fatalf("expected first XFF IP 203.0.113.9, got %q", got)
	}

	// Rate limiter enforces limit=2 across both ephemeral ports
	key := "test-em-port-fix:" + extractClientIP(r1)
	if !allowEmbedRate(key, 2) || !allowEmbedRate("test-em-port-fix:"+extractClientIP(r2), 2) {
		t.Fatalf("expected first 2 requests to pass")
	}
	if allowEmbedRate("test-em-port-fix:"+extractClientIP(r2), 2) {
		t.Fatalf("expected 3rd request from same IP on another port to be rate-limited")
	}
}

func TestHandleUpdateEvalSuite_Guards(t *testing.T) {
	srv := &Server{}
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-fin1", Role: "member"})
	reqM := httptest.NewRequest(http.MethodPut, "/api/v1/evals/suites/evals-1", bytes.NewBufferString(`{"cases":[{"prompt":"hi"}]}`)).WithContext(memberCtx)
	recM := httptest.NewRecorder()
	srv.handleUpdateEvalSuite(recM, reqM)
	if recM.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for member updating eval suite, got %d", recM.Code)
	}

	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-admin", Role: "dept_admin"})
	reqEmpty := httptest.NewRequest(http.MethodPut, "/api/v1/evals/suites/evals-1", bytes.NewBufferString(`{"cases":[]}`)).WithContext(adminCtx)
	recEmpty := httptest.NewRecorder()
	srv.handleUpdateEvalSuite(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty cases array, got %d", recEmpty.Code)
	}
}

func TestExtractClientIPProxyBoundary(t *testing.T) {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	r.RemoteAddr = "10.0.0.2:4000"
	r.Header.Set("X-Real-IP", "192.0.2.8")
	r.Header.Set("X-Forwarded-For", "192.0.2.7")
	t.Setenv("CORPDOCK_TRUSTED_PROXIES", "")
	if got := extractClientIP(r); got != "10.0.0.2" {
		t.Fatal(got)
	}
	t.Setenv("CORPDOCK_TRUSTED_PROXIES", "10.0.0.2")
	r.Header.Add("X-Forwarded-For", "10.0.0.3")
	if got := extractClientIP(r); got != "10.0.0.3" {
		t.Fatal(got)
	}
	for _, chain := range []string{"192.0.2.7, invalid", "10.0.0.2", "192.0.2.7, "} {
		r.Header.Set("X-Forwarded-For", chain)
		if got := extractClientIP(r); got != "10.0.0.2" {
			t.Fatalf("%q: got %s", chain, got)
		}
	}
}
