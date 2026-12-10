package security

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestUploadGuardPEAndPDFEdgeCases(t *testing.T) {
	// Blank / dot filenames rejected
	for _, bad := range []string{"", " ", ".", ".."} {
		if err := ValidateUploadedFile(bad, []byte("hello")); err == nil {
			t.Errorf("expected error for filename %q", bad)
		}
	}

	// Windows PE with pointer at offset 0x3C pointing to "PE\0\0" at offset 0x40
	pe := make([]byte, 72)
	pe[0], pe[1] = 'M', 'Z'
	pe[0x3c] = 0x40
	copy(pe[0x40:], []byte{'P', 'E', 0, 0})
	if err := ValidateUploadedFile("invoice.pdf", pe); err == nil {
		t.Fatalf("expected PE magic header to be blocked")
	}

	// macOS Mach-O universal fat binary header (0xCAFEBABE)
	macho := []byte{0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02}
	if err := ValidateUploadedFile("report.docx", macho); err == nil {
		t.Fatalf("expected Mach-O fat binary to be blocked")
	}

	// Valid PDF larger than 1024 bytes with %PDF- header inside prefix passes
	bigPDF := append([]byte("%PDF-1.7\n"), make([]byte, 2048)...)
	if err := ValidateUploadedFile("manual.pdf", bigPDF); err != nil {
		t.Fatalf("valid >1KB PDF rejected: %v", err)
	}
	// Spoofed .pdf lacking %PDF- header rejected
	if err := ValidateUploadedFile("spoof.pdf", []byte("<html>not a pdf</html>")); err == nil {
		t.Fatalf("expected spoofed PDF without %%PDF- header to be blocked")
	}
}

func TestRestrictedIPsAndSafeHTTPClient(t *testing.T) {
	if !IsRestrictedIP(nil) {
		t.Fatalf("nil IP must be treated as restricted")
	}
	for _, s := range []string{"127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "fc00::1", "224.0.0.1"} {
		if !IsRestrictedIP(net.ParseIP(s)) {
			t.Errorf("expected %s to be restricted", s)
		}
	}
	if IsRestrictedIP(net.ParseIP("8.8.8.8")) {
		t.Fatalf("8.8.8.8 should be public")
	}

	// Safe HTTP client against local httptest server: blocked when allowPrivate=false, allowed when allowPrivate=true
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()

	strictClient := NewSafeHTTPClient(3*time.Second, false)
	if resp, err := strictClient.Get(srv.URL); err == nil {
		_ = resp.Body.Close()
		t.Fatalf("strict safe HTTP client must block loopback %s", srv.URL)
	}

	lanClient := NewSafeHTTPClient(3*time.Second, true)
	resp, err := lanClient.Get(srv.URL)
	if err != nil {
		t.Fatalf("allowPrivate safe HTTP client failed: %v", err)
	}
	_ = resp.Body.Close()

	// ValidateExternalURL with allowPrivate=true permits local IP but still blocks cloud metadata & bad schemes
	if err := ValidateExternalURL(context.Background(), srv.URL, true); err != nil {
		t.Fatalf("ValidateExternalURL(allowPrivate=true) should permit loopback: %v", err)
	}
	if err := ValidateExternalURL(context.Background(), "", false); err == nil {
		t.Fatalf("empty URL must be rejected")
	}
	if err := ValidateExternalURL(context.Background(), "ftp://example.com/a", false); err == nil {
		t.Fatalf("ftp scheme must be rejected")
	}
}
