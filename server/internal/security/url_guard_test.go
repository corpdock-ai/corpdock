package security

import (
	"context"
	"net"
	"testing"
)

func TestURLGuardBlocksPrivateAndMetadataTargets(t *testing.T) {
	blocked := []string{
		"http://127.0.0.1:8080/api/v1/health",
		"http://localhost:5432/",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/admin",
		"http://172.16.0.5/secret",
		"http://192.168.1.1/",
		"http://100.64.0.1/",
		"http://[::1]:8080/",
		"http://[::ffff:127.0.0.1]:8080/",
		"http://postgres:5432/",
		"http://host.docker.internal:8080/",
		"file:///etc/passwd",
		"gopher://127.0.0.1:6379/_INFO",
	}
	ctx := context.Background()
	for _, u := range blocked {
		if err := ValidateExternalURL(ctx, u, false); err == nil {
			t.Errorf("expected SSRF block for %s, but allowed", u)
		}
	}

	if IsRestrictedIP(net.ParseIP("8.8.8.8")) {
		t.Errorf("expected public IP 8.8.8.8 to be allowed")
	}
	if !IsRestrictedIP(net.ParseIP("169.254.169.254")) {
		t.Errorf("expected AWS/GCP metadata IP to be restricted")
	}

	// Admin plugin endpoints: allow enterprise self-hosted LAN, always block cloud metadata
	for _, bad := range []string{
		"http://169.254.169.254/latest/meta-data",
		"http://100.100.100.200/latest/meta-data",
		"http://metadata.google.internal/computeMetadata/v1/",
		"file:///etc/passwd",
	} {
		if err := ValidateServiceEndpointURL(bad); err == nil {
			t.Errorf("expected ValidateServiceEndpointURL to block %s", bad)
		}
	}
	for _, okURL := range []string{
		"https://api.siliconflow.cn/v1/rerank",
		"http://192.168.1.50:9380",
		"http://ragflow:9380",
	} {
		if err := ValidateServiceEndpointURL(okURL); err != nil {
			t.Errorf("expected ValidateServiceEndpointURL to allow %s, got %v", okURL, err)
		}
	}
}
