package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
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
	ok1, rem1, reset1 := lim.AllowWithInfo("key-1", 2)
	if !ok1 || rem1 != 1 || reset1 < 1 {
		t.Fatalf("first request should pass with remaining=1, got ok=%v rem=%d reset=%d", ok1, rem1, reset1)
	}
	ok2, rem2, _ := lim.AllowWithInfo("key-1", 2)
	if !ok2 || rem2 != 0 {
		t.Fatalf("second request should pass with remaining=0, got ok=%v rem=%d", ok2, rem2)
	}
	ok3, rem3, reset3 := lim.AllowWithInfo("key-1", 2)
	if ok3 || rem3 != 0 || reset3 < 1 {
		t.Fatalf("third request in same minute should be throttled, got ok=%v rem=%d reset=%d", ok3, rem3, reset3)
	}
	rec := httptest.NewRecorder()
	writeRateLimitHeaders(rec, 2, rem3, reset3, true)
	if rec.Header().Get("X-RateLimit-Limit-Requests") != "2" || rec.Header().Get("X-RateLimit-Remaining-Requests") != "0" || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("missing expected rate-limit headers: %+v", rec.Header())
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

func TestRateLimitersBoundedEviction(t *testing.T) {
	lim := newAPIKeyRateLimiter()
	for i := 0; i < 4500; i++ {
		lim.AllowWithInfo(fmt.Sprintf("key-%d", i), 10)
	}
	lim.mu.Lock()
	nKeys := len(lim.buckets)
	lim.mu.Unlock()
	if nKeys > maxRateLimitBuckets {
		t.Fatalf("apiKeyRateLimiter exceeded bounded bucket cap: %d > %d", nKeys, maxRateLimitBuckets)
	}

	loginLim := newLoginRateLimiter()
	for i := 0; i < 4500; i++ {
		loginLim.Allow(fmt.Sprintf("10.0.%d.%d", i/256, i%256), 15, time.Minute)
	}
	loginLim.mu.Lock()
	nIPs := len(loginLim.buckets)
	loginLim.mu.Unlock()
	if nIPs > 4096 {
		t.Fatalf("loginRateLimiter exceeded bounded bucket cap: %d > 4096", nIPs)
	}
}

func TestOpenAIGatewayCachedTokensAndApprovalPause_NonStream(t *testing.T) {
	ch := make(chan core.AgentEvent, 4)
	ch <- core.AgentEvent{Type: core.EventToolCall, Content: "erp_update_price"}
	ch <- core.AgentEvent{
		Type:     core.EventApprovalRequired,
		Content:  "修改 ERP 价格前须人工批准",
		Metadata: map[string]any{"approval_id": "appr-gw-01"},
	}
	ch <- core.AgentEvent{
		Type: core.EventDone,
		Metadata: map[string]any{
			"prompt_tokens":     12000,
			"completion_tokens": 180,
			"cached_tokens":     9600,
		},
	}
	close(ch)

	out := collectOpenAINonStreamOutcome(ch)
	if out.PendingApprovalID != "appr-gw-01" {
		t.Fatalf("expected pending_approval_id=appr-gw-01, got %q", out.PendingApprovalID)
	}
	if !strings.Contains(out.FinalContent, "appr-gw-01") || !strings.Contains(out.FinalContent, "人工确认门控") {
		t.Fatalf("expected approval notice in final content, got %q", out.FinalContent)
	}
	if out.PromptToks != 12000 || out.CompToks != 180 || out.CachedToks != 9600 {
		t.Fatalf("unexpected usage tokens: %+v", out)
	}
	if len(out.ToolsUsed) != 1 || out.ToolsUsed[0] != "erp_update_price" {
		t.Fatalf("unexpected tools_used: %+v", out.ToolsUsed)
	}
}

func TestOpenAIGatewayCachedTokensAndApprovalPause_Stream(t *testing.T) {
	ch := make(chan core.AgentEvent, 3)
	ch <- core.AgentEvent{
		Type:     core.EventApprovalRequired,
		Content:  "技能执行需二次确认",
		Metadata: map[string]any{"approval_id": "appr-gw-stream-02"},
	}
	ch <- core.AgentEvent{
		Type: core.EventDone,
		Metadata: map[string]any{
			"prompt_tokens":     float64(8000),
			"completion_tokens": float64(120),
			"cached_tokens":     float64(6400),
		},
	}
	close(ch)

	var chunks []map[string]any
	streamOpenAICompletionEvents(ch, "chatcmpl-test", 1700000000, "corpdock-default", true, func(p map[string]any) {
		chunks = append(chunks, p)
	})
	if len(chunks) != 4 {
		t.Fatalf("expected 4 chunks (role, approval notice, stop, usage), got %d", len(chunks))
	}
	usage, ok := chunks[3]["usage"].(map[string]any)
	if !ok {
		t.Fatalf("missing final usage chunk: %+v", chunks[3])
	}
	details, _ := usage["prompt_tokens_details"].(map[string]any)
	if details["cached_tokens"] != 6400 || usage["total_tokens"] != 8120 {
		t.Fatalf("unexpected streaming usage details: %+v", usage)
	}
	noticeChoices, _ := chunks[1]["choices"].([]map[string]any)
	delta, _ := noticeChoices[0]["delta"].(map[string]any)
	if !strings.Contains(fmt.Sprint(delta["content"]), "appr-gw-stream-02") {
		t.Fatalf("expected approval ID in streamed delta, got %+v", delta)
	}
}
