package security

import (
	"context"
	"net"
	"testing"
	"time"
)

func TestIsRestrictedIP_EdgeCases(t *testing.T) {
	restricted := []string{
		"127.0.0.1",
		"10.0.0.1",
		"172.16.5.9",
		"192.168.1.100",
		"169.254.169.254",
		"100.64.0.10",
		"198.18.0.1",
		"0.0.0.0",
		"::1",
		"fc00::1",
		"fe80::1",
		"::ffff:127.0.0.1",
		"::ffff:169.254.169.254",
	}
	for _, s := range restricted {
		ip := net.ParseIP(s)
		if !IsRestrictedIP(ip) {
			t.Errorf("expected %s to be restricted", s)
		}
	}
	if !IsRestrictedIP(nil) {
		t.Errorf("expected nil IP to be restricted")
	}
	public := []string{"8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"}
	for _, s := range public {
		if IsRestrictedIP(net.ParseIP(s)) {
			t.Errorf("expected public IP %s to be allowed", s)
		}
	}
}

func TestValidateServiceEndpointURL_MetadataAndLAN(t *testing.T) {
	blocked := []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://100.100.100.200/latest/meta-data/",
		"http://metadata.google.internal/computeMetadata/v1/",
		"http://metadata.azure.internal/",
		"http://[fe80::1]/mcp",
		"http://0.0.0.0:8080/mcp",
		"file:///etc/passwd",
		"gopher://127.0.0.1:6379/",
		"http:///no-host",
		"http://corpdock-rustfs:9000",
		"http://corpdock-postgres:5432",
		"http://corpdock-server:8080",
	}
	for _, u := range blocked {
		if err := ValidateServiceEndpointURL(u); err == nil {
			t.Errorf("expected ValidateServiceEndpointURL(%q) to block", u)
		}
	}
	allowed := []string{
		"http://corpdock-searxng:8080",
		"http://192.168.2.114:9380/api/v1/retrieval",
		"https://mcp.example.com/mcp",
	}
	for _, u := range allowed {
		if err := ValidateServiceEndpointURL(u); err != nil {
			t.Errorf("expected ValidateServiceEndpointURL(%q) to allow, got %v", u, err)
		}
	}
}

func TestValidateExternalURL_InternalDockerHosts(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	for _, h := range []string{
		"http://corpdock-rustfs:9000/corpdock",
		"http://corpdock-docreader:50051",
		"http://corpdock-searxng:8080/search",
		"http://corpdock-postgres:5432",
		"http://redis:6379",
		"http://app.localhost/secret",
		"http://svc.internal/admin",
		"http://169.254.169.254/latest",
	} {
		if err := ValidateExternalURL(ctx, h, false); err == nil {
			t.Errorf("expected ValidateExternalURL(%q, false) to block", h)
		}
	}
	// allowPrivate=true permits internal compose addresses
	if err := ValidateExternalURL(ctx, "http://corpdock-searxng:8080/search", true); err != nil {
		t.Errorf("expected allowPrivate=true to pass, got %v", err)
	}
}

func TestNewSafeHTTPClient_BlocksLoopbackDial(t *testing.T) {
	c := NewSafeHTTPClient(2*time.Second, false)
	_, err := c.Get("http://127.0.0.1:1/secret")
	if err == nil {
		t.Fatalf("expected SafeHTTPClient to block loopback dial")
	}
}
