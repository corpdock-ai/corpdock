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
}
