package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestSanitizeSnapshotValueRedactsNestedSecrets(t *testing.T) {
	input := map[string]any{
		"provider":      "rustfs",
		"endpoint":      "http://rustfs:9000",
		"access_key":    "rustfsadmin",
		"secret_key":    "super-secret-value-123",
		"webhook_url":   "https://open.feishu.cn/open-apis/bot/v2/hook/abc",
		"empty_token":   "",
		"nested_config": map[string]any{
			"api_key":   "sk-live-secret",
			"safe_mode": true,
			"auth_list": []any{
				map[string]any{"password": "p@ss", "name": "primary"},
			},
		},
	}

	cleaned := sanitizeSnapshotValue(input)
	rawBytes, err := json.Marshal(cleaned)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	raw := string(rawBytes)
	for _, leaked := range []string{"rustfsadmin", "super-secret-value-123", "sk-live-secret", "p@ss", "bot/v2/hook/abc"} {
		if strings.Contains(raw, leaked) {
			t.Fatalf("secret %q leaked into sanitized snapshot: %s", leaked, raw)
		}
	}
	if !strings.Contains(raw, `"provider":"rustfs"`) || !strings.Contains(raw, `"safe_mode":true`) {
		t.Fatalf("safe metadata fields were unexpectedly stripped: %s", raw)
	}
	if !strings.Contains(raw, `"empty_token":""`) {
		t.Fatalf("empty string secret should stay empty rather than [REDACTED]: %s", raw)
	}
}

func TestConfigSnapshotRBACSuperAdminOnly(t *testing.T) {
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/config-snapshot", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied GET /api/v1/system/config-snapshot")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/config-snapshot", RequestPrincipal{Role: "dept_admin"}); ok {
		t.Fatalf("dept_admin must be denied GET /api/v1/system/config-snapshot")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/system/config-snapshot", RequestPrincipal{Role: "super_admin"}); !ok {
		t.Fatalf("super_admin must be allowed GET /api/v1/system/config-snapshot")
	}
}
