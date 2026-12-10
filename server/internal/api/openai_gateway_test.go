package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGenerateEnterpriseAPIKeyAndHash(t *testing.T) {
	raw1, pref1, hash1, err := GenerateEnterpriseAPIKey()
	if err != nil {
		t.Fatalf("GenerateEnterpriseAPIKey err: %v", err)
	}
	raw2, _, hash2, err := GenerateEnterpriseAPIKey()
	if err != nil {
		t.Fatalf("GenerateEnterpriseAPIKey 2 err: %v", err)
	}
	if !strings.HasPrefix(raw1, "cd_sk_") || len(raw1) != 54 {
		t.Fatalf("unexpected key format: %q (len=%d)", raw1, len(raw1))
	}
	if !strings.HasPrefix(pref1, "cd_sk_") || !strings.Contains(pref1, "...") {
		t.Fatalf("unexpected prefix format: %q", pref1)
	}
	if raw1 == raw2 || hash1 == hash2 {
		t.Fatalf("keys must be unique")
	}
	if HashAPIKey(raw1) != hash1 || len(hash1) != 64 {
		t.Fatalf("hash mismatch or wrong length: %s", hash1)
	}
}

func TestExtractOpenAIPrompt(t *testing.T) {
	// 1. Simple single-turn user message
	p1 := ExtractOpenAIPrompt([]openAIChatMessage{{Role: "user", Content: "查北京出差住宿上限"}})
	if p1 != "查北京出差住宿上限" {
		t.Fatalf("single turn mismatch: %q", p1)
	}

	// 2. Multimodal content parts + system + multi-turn history
	p2 := ExtractOpenAIPrompt([]openAIChatMessage{
		{Role: "system", Content: "只返回 JSON"},
		{Role: "user", Content: "先介绍公司制度"},
		{Role: "assistant", Content: "好的，已检索"},
		{Role: "user", Content: []any{
			map[string]any{"type": "text", "text": "那一线城市住宿标准是多少？"},
		}},
	})
	if !strings.Contains(p2, "只返回 JSON") || !strings.Contains(p2, "先介绍公司制度") || !strings.Contains(p2, "一线城市住宿标准是多少") {
		t.Fatalf("multi-turn extraction failed: %q", p2)
	}
}

func TestAPIKeyRateLimiter(t *testing.T) {
	lim := newAPIKeyRateLimiter()
	if !lim.Allow("key-1", 2) || !lim.Allow("key-1", 2) {
		t.Fatalf("first two requests should pass")
	}
	if lim.Allow("key-1", 2) {
		t.Fatalf("third request in same minute should be throttled")
	}
	if !lim.Allow("key-2", 2) {
		t.Fatalf("independent key should pass")
	}
}

func TestOpenAIGatewayRejectsMissingOrInvalidKey(t *testing.T) {
	s := &Server{apiKeyLimiter: newAPIKeyRateLimiter()}

	req := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	rec := httptest.NewRecorder()
	s.handleOpenAIListModels(rec, req)
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), "invalid_api_key") {
		t.Fatalf("expected 401 invalid_api_key, got %d %s", rec.Code, rec.Body.String())
	}

	req2 := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"corpdock-default","messages":[{"role":"user","content":"hi"}]}`))
	req2.Header.Set("Authorization", "Bearer sk-not-corpdock")
	rec2 := httptest.NewRecorder()
	s.handleOpenAIChatCompletions(rec2, req2)
	if rec2.Code != http.StatusUnauthorized || !strings.Contains(rec2.Body.String(), "invalid_api_key") {
		t.Fatalf("expected 401 for non-corpdock prefix, got %d %s", rec2.Code, rec2.Body.String())
	}
}
