package api

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
)

func TestValidateCronExpr(t *testing.T) {
	for _, valid := range []string{"0 9 * * *", "0 9 * * 1-5", "*/15 * * * *", "30 18 1 * *"} {
		if err := validateCronExpr(valid); err != nil {
			t.Fatalf("expected cron %q to be valid, got %v", valid, err)
		}
	}
	for _, bad := range []string{"", "not a cron", "99 99 * * *", "* * *"} {
		if err := validateCronExpr(bad); err == nil {
			t.Fatalf("expected cron %q to be rejected", bad)
		}
	}
}

func TestValidateWebhookTargetsAndMasking(t *testing.T) {
	if err := validateWebhookTargets([]gov.WebhookTarget{
		{URL: "https://hooks.example.com/corpdock"},
		{URL: "http://192.168.1.50:8080/hook"},
	}); err != nil {
		t.Fatalf("expected legitimate webhook targets to pass, got %v", err)
	}
	for _, badURL := range []string{"http://169.254.169.254/latest/meta-data/", "http://corpdock-rustfs:9000/hook", "file:///etc/passwd"} {
		if err := validateWebhookTargets([]gov.WebhookTarget{{URL: badURL}}); err == nil {
			t.Fatalf("expected SSRF webhook URL %q to be rejected", badURL)
		}
	}

	raw, _ := json.Marshal([]gov.WebhookTarget{
		{Type: "webhook", URL: "https://erp.example.com/hook", Secret: "top-secret-hmac-123"},
	})
	masked := string(maskWebhookTargetsJSON(raw))
	if strings.Contains(masked, "top-secret-hmac-123") || !strings.Contains(masked, "********") {
		t.Fatalf("expected webhook secret to be masked, got %s", masked)
	}
}
