package api

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestEvaluateAPIKeyExpiry(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)

	if d, soon, exp := evaluateAPIKeyExpiry(nil, false, now); d != nil || soon || exp {
		t.Fatalf("nil expiry should never expire: got d=%v soon=%v exp=%v", d, soon, exp)
	}

	in5d := now.Add(5*24*time.Hour + time.Hour)
	if d, soon, exp := evaluateAPIKeyExpiry(&in5d, false, now); d == nil || *d != 5 || !soon || exp {
		t.Fatalf("5-day active key should be expiringSoon: got d=%v soon=%v exp=%v", d, soon, exp)
	}

	in30d := now.Add(30 * 24 * time.Hour)
	if d, soon, exp := evaluateAPIKeyExpiry(&in30d, false, now); d == nil || *d != 30 || soon || exp {
		t.Fatalf("30-day active key should not be expiringSoon: got d=%v soon=%v exp=%v", d, soon, exp)
	}

	ago2d := now.Add(-48 * time.Hour)
	if d, soon, exp := evaluateAPIKeyExpiry(&ago2d, false, now); d == nil || soon || !exp {
		t.Fatalf("past key should be expired: got d=%v soon=%v exp=%v", d, soon, exp)
	}

	// Revoked keys must not trigger expiringSoon / expired alerts
	if _, soon, exp := evaluateAPIKeyExpiry(&in5d, true, now); soon || exp {
		t.Fatalf("revoked key should not alert expiringSoon/expired")
	}
}

func TestAPIKeyRateLimiterAndHeaders(t *testing.T) {
	lim := newAPIKeyRateLimiter()
	ok1, rem1, _ := lim.AllowWithInfo("key-1", 2)
	ok2, rem2, _ := lim.AllowWithInfo("key-1", 2)
	ok3, rem3, reset3 := lim.AllowWithInfo("key-1", 2)
	if !ok1 || rem1 != 1 || !ok2 || rem2 != 0 {
		t.Fatalf("first 2 requests should pass with remaining 1 then 0: got (%v,%d) (%v,%d)", ok1, rem1, ok2, rem2)
	}
	if ok3 || rem3 != 0 || reset3 < 1 {
		t.Fatalf("3rd request must be throttled with positive reset: got (%v,%d,%d)", ok3, rem3, reset3)
	}

	rec := httptest.NewRecorder()
	writeRateLimitHeaders(rec, 2, 0, reset3, true)
	if rec.Header().Get("X-RateLimit-Limit-Requests") != "2" || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("expected standard rate-limit + Retry-After headers, got %+v", rec.Header())
	}
}

func TestGenerateEnterpriseAPIKeyAndExtractOpenAIPrompt(t *testing.T) {
	raw, prefix, hash, err := GenerateEnterpriseAPIKey()
	if err != nil {
		t.Fatalf("GenerateEnterpriseAPIKey failed: %v", err)
	}
	if !strings.HasPrefix(raw, "cd_sk_") || len(raw) != len("cd_sk_")+48 {
		t.Fatalf("unexpected key format: %q", raw)
	}
	if !strings.Contains(prefix, "...") || hash != HashAPIKey(raw) || len(hash) != 64 {
		t.Fatalf("prefix/hash mismatch: prefix=%q hashLen=%d", prefix, len(hash))
	}

	prompt := ExtractOpenAIPrompt([]openAIChatMessage{
		{Role: "system", Content: "请用中文回答"},
		{Role: "user", Content: []any{
			map[string]any{"type": "text", "text": "差旅住宿上限是多少？"},
		}},
	})
	if !strings.Contains(prompt, "请用中文回答") || !strings.Contains(prompt, "差旅住宿上限是多少？") {
		t.Fatalf("ExtractOpenAIPrompt failed to assemble multimodal content: %q", prompt)
	}
}
