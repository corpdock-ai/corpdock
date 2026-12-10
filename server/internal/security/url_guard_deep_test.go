package security

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSSRFBypassVectorsAndTrailingDots(t *testing.T) {
	ctx := context.Background()

	// FQDN trailing-dot and IPv4-mapped IPv6 bypass attempts must be blocked in ValidateServiceEndpointURL
	serviceBlocked := []string{
		"http://corpdock-rustfs.:9000",
		"http://postgres.:5432",
		"http://metadata.google.internal./computeMetadata/v1/",
		"http://[::ffff:169.254.169.254]/latest/meta-data/",
		"http://[::ffff:100.100.100.200]/latest/meta-data/",
		"http://[fe80::1]/",
		"http://0.0.0.0:8080/",
		"gopher://127.0.0.1:6379/",
		"file:///etc/passwd",
		"http://",
	}
	for _, u := range serviceBlocked {
		if err := ValidateServiceEndpointURL(u); err == nil {
			t.Fatalf("ValidateServiceEndpointURL should block %q, but allowed it", u)
		}
	}

	// External URL guard blocks trailing-dot localhost, IPv6 loopback/ULA, and non-http schemes
	externalBlocked := []string{
		"http://localhost./secret",
		"http://sub.localhost./",
		"http://corpdock-searxng.:8080/",
		"http://[::1]:8080/",
		"http://[fc00::1]/",
		"http://127.0.0.1:8080/",
		"http://10.0.0.1/",
		"http://172.16.0.1/",
		"http://192.168.1.1/",
		"ftp://example.com/a.txt",
		"http://",
	}
	for _, u := range externalBlocked {
		if err := ValidateExternalURL(ctx, u, false); err == nil {
			t.Fatalf("ValidateExternalURL(allowPrivate=false) should block %q", u)
		}
	}

	// allowPrivate=true permits private hosts while still rejecting non-http schemes
	if err := ValidateExternalURL(ctx, "http://192.168.2.10:8080/api", true); err != nil {
		t.Fatalf("expected private URL allowed when allowPrivate=true, got: %v", err)
	}
	if err := ValidateExternalURL(ctx, "file:///etc/passwd", true); err == nil {
		t.Fatalf("expected file:// rejected even when allowPrivate=true")
	}
}

func TestSafeHTTPClientDialAndRedirectSSRFBlock(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "http://169.254.169.254/latest/meta-data/", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()

	// Strict client (allowPrivate=false) must refuse dialing local httptest server (127.0.0.1)
	strictClient := NewSafeHTTPClient(3*time.Second, false)
	if _, err := strictClient.Get(srv.URL); err == nil {
		t.Fatalf("expected NewSafeHTTPClient(allowPrivate=false) to block 127.0.0.1 dial")
	}

	// Private-allowed client succeeds on normal path
	lanClient := NewSafeHTTPClient(3*time.Second, true)
	resp, err := lanClient.Get(srv.URL)
	if err != nil {
		t.Fatalf("expected NewSafeHTTPClient(allowPrivate=true) to succeed on LAN server, got: %v", err)
	}
	_ = resp.Body.Close()

	// CheckRedirect limit enforcement (>5 redirects)
	loopSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/loop", http.StatusFound)
	}))
	defer loopSrv.Close()
	if _, err := lanClient.Get(loopSrv.URL); err == nil {
		t.Fatalf("expected redirect loop > 5 hops to fail")
	}
}

func TestValidateUploadedFileSpoofing(t *testing.T) {
	// PE executable disguised as .pdf must be rejected
	if err := ValidateUploadedFile("invoice.pdf", []byte("MZ\x90\x00\x03\x00\x00\x00fake")); err == nil {
		t.Fatalf("expected PE binary disguised as .pdf to be blocked")
	}
	// Disallowed executable extension
	if err := ValidateUploadedFile("shell.exe", []byte("MZ\x90\x00")); err == nil {
		t.Fatalf("expected .exe upload to be blocked")
	}
	// Valid PDF magic header passes
	if err := ValidateUploadedFile("report.pdf", []byte("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n")); err != nil {
		t.Fatalf("expected valid PDF to pass, got: %v", err)
	}
	// Valid UTF-8 Markdown passes
	if err := ValidateUploadedFile("guide.md", []byte("# 企业差旅制度\n一线城市 550 元/晚\n")); err != nil {
		t.Fatalf("expected valid Markdown to pass, got: %v", err)
	}
}
