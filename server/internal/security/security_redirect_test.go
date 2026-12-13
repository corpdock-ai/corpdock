package security

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestIsRestrictedIPEdgeCases(t *testing.T) {
	if !IsRestrictedIP(nil) {
		t.Fatal("nil IP must be restricted")
	}
	restricted := []string{
		"127.0.0.1",
		"10.0.0.1",
		"169.254.169.254",
		"100.64.0.1",
		"198.18.0.1",
		"0.0.0.0",
		"::1",
		"fc00::1",
		"fe80::1",
		"::ffff:127.0.0.1",
	}
	for _, s := range restricted {
		if !IsRestrictedIP(net.ParseIP(s)) {
			t.Fatalf("expected IP %s to be restricted", s)
		}
	}
	for _, pub := range []string{"1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"} {
		if IsRestrictedIP(net.ParseIP(pub)) {
			t.Fatalf("expected public IP %s to be allowed", pub)
		}
	}
}

func TestValidateExternalURLAndServiceEndpointEdges(t *testing.T) {
	ctx := context.Background()
	if err := ValidateExternalURL(ctx, "https://1.1.1.1/health", false); err != nil {
		t.Fatalf("public IP literal should pass: %v", err)
	}
	if err := ValidateExternalURL(ctx, "http://127.0.0.1:8080/ok", true); err != nil {
		t.Fatalf("allowPrivate=true should allow localhost: %v", err)
	}
	for _, bad := range []string{
		"file:///etc/passwd",
		"gopher://127.0.0.1:6379/_INFO",
		"http://",
		"http://corpdock-postgres:5432/",
		"http://searxng:8080/",
		"http://198.18.0.10/",
	} {
		if err := ValidateExternalURL(ctx, bad, false); err == nil {
			t.Fatalf("expected SSRF block for %q", bad)
		}
	}

	if err := ValidateServiceEndpointURL("http://[fe80::1]:8080"); err == nil {
		t.Fatal("expected IPv6 link-local to be blocked in ValidateServiceEndpointURL")
	}
	if err := ValidateServiceEndpointURL("http://0.0.0.0:9000"); err == nil {
		t.Fatal("expected unspecified IP 0.0.0.0 to be blocked in ValidateServiceEndpointURL")
	}
}

func TestSafeHTTPClientDialGuardAndRedirectCap(t *testing.T) {
	var hops int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hops++
		http.Redirect(w, r, "/loop", http.StatusFound)
	}))
	defer srv.Close()

	// 1. Default strict client blocks dialing localhost httptest server at dial time
	strictCli := NewSafeHTTPClient(3*time.Second, false)
	if _, err := strictCli.Get(srv.URL); err == nil {
		t.Fatal("strict safe client must block loopback server")
	}

	// 2. Private-allowed client enforces max 5 redirects
	privCli := NewSafeHTTPClient(3*time.Second, true)
	_, err := privCli.Get(srv.URL)
	if err == nil || !strings.Contains(err.Error(), "重定向次数超过安全上限") {
		t.Fatalf("expected redirect cap error, got: %v (hops=%d)", err, hops)
	}
}
