package drivers

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestIsRetryableLLMError(t *testing.T) {
	retryable := []error{
		errors.New("HTTP 429 Too Many Requests"),
		errors.New("rate_limit_exceeded: please slow down"),
		errors.New("status code: 502 Bad Gateway"),
		errors.New("status code: 503 Service Unavailable"),
		errors.New("status code: 504 Gateway Timeout"),
		errors.New("read tcp: connection reset by peer"),
		errors.New("unexpected EOF"),
		errors.New("net/http: TLS handshake timeout"),
		errors.New("dial tcp: lookup api.siliconflow.cn on 127.0.0.11:53: no such host"),
	}
	for _, err := range retryable {
		if !IsRetryableLLMError(err) {
			t.Errorf("expected retryable=true for %q", err)
		}
	}

	nonRetryable := []error{
		nil,
		context.Canceled,
		context.DeadlineExceeded,
		errors.New("status code: 400 Bad Request"),
		errors.New("status code: 401 Unauthorized: invalid_api_key"),
		errors.New("status code: 403 Forbidden"),
		errors.New("status code: 404 model_not_found"),
		errors.New("insufficient_quota: please top up"),
		errors.New("maximum context length exceeded"),
	}
	for _, err := range nonRetryable {
		if IsRetryableLLMError(err) {
			t.Errorf("expected retryable=false for %v", err)
		}
	}
}

func TestRetryWithBackoff_TransientSuccessPermanentFailFastAndCancel(t *testing.T) {
	before := SnapshotLLMRetryStats()

	// 1. Fails twice with 503, succeeds on attempt 2
	attempts := 0
	retriesNotified := 0
	val, err := RetryWithBackoff(context.Background(), 3, 5*time.Millisecond, func(attempt int) (string, error) {
		attempts++
		if attempt < 2 {
			return "", errors.New("status code: 503 Service Unavailable")
		}
		return "ok-stream", nil
	}, func(attempt int, delay time.Duration, rErr error) {
		retriesNotified++
	})
	if err != nil || val != "ok-stream" || attempts != 3 || retriesNotified != 2 {
		t.Fatalf("unexpected transient recovery: val=%q err=%v attempts=%d notified=%d", val, err, attempts, retriesNotified)
	}

	// 2. Permanent 401 fails immediately without retrying
	permAttempts := 0
	_, err = RetryWithBackoff(context.Background(), 3, 5*time.Millisecond, func(_ int) (string, error) {
		permAttempts++
		return "", errors.New("status code: 401 invalid_api_key")
	}, nil)
	if err == nil || permAttempts != 1 {
		t.Fatalf("expected permanent 401 fail-fast (1 attempt), got attempts=%d err=%v", permAttempts, err)
	}

	// 3. Exhausts retries on persistent 429
	exhAttempts := 0
	_, err = RetryWithBackoff(context.Background(), 2, 5*time.Millisecond, func(_ int) (string, error) {
		exhAttempts++
		return "", errors.New("HTTP 429 rate limit")
	}, nil)
	if err == nil || exhAttempts != 3 {
		t.Fatalf("expected 3 attempts on exhausted 429, got %d err=%v", exhAttempts, err)
	}

	// 4. Context cancellation aborts backoff immediately
	ctx, cancel := context.WithCancel(context.Background())
	start := time.Now()
	_, err = RetryWithBackoff(ctx, 3, 2*time.Second, func(attempt int) (string, error) {
		if attempt == 0 {
			go func() {
				time.Sleep(15 * time.Millisecond)
				cancel()
			}()
			return "", errors.New("502 Bad Gateway")
		}
		return "should-not-run", nil
	}, nil)
	if !errors.Is(err, context.Canceled) || time.Since(start) > 500*time.Millisecond {
		t.Fatalf("expected fast ctx cancel during backoff, got err=%v elapsed=%v", err, time.Since(start))
	}

	after := SnapshotLLMRetryStats()
	if after.RetriesTotal < before.RetriesTotal+4 || after.SucceededTotal < before.SucceededTotal+1 || after.ExhaustedTotal < before.ExhaustedTotal+1 {
		t.Fatalf("telemetry counters did not increment as expected: before=%+v after=%+v", before, after)
	}
}

func TestStripOrphanThinkTagsIncludingUnclosedTruncation(t *testing.T) {
	// Closed <think> block
	clean, think := StripOrphanThinkTags("<think>先查知识库</think>一线城市住宿上限 550 元。")
	if clean != "一线城市住宿上限 550 元。" || think != "先查知识库" {
		t.Fatalf("closed think mismatch: clean=%q think=%q", clean, think)
	}

	// Dangling unclosed <think> block caused by max_tokens truncation
	clean2, think2 := StripOrphanThinkTags("这是前半段结论。<think>内部未闭合推理草稿...")
	if clean2 != "这是前半段结论。" || think2 != "内部未闭合推理草稿..." {
		t.Fatalf("unclosed think leaked raw tag: clean=%q think=%q", clean2, think2)
	}

	// Parallel tool classifier
	if !CanExecuteTurnInParallel([]string{"kb_search", "wiki_search"}) {
		t.Fatalf("read-only tools should be parallel-safe")
	}
	if CanExecuteTurnInParallel([]string{"kb_search", "sandbox_bash"}) {
		t.Fatalf("sandbox_bash must force sequential execution")
	}
}

func TestDetectLeakedPseudoToolCall(t *testing.T) {
	// Real DeepSeek leaked pseudo-XML captured during overnight multi-hop QA
	bad1 := `我先在企业知识库中检索相关信息。 <kb_search"> <query>2022年特斯拉和比亚迪交付量</query> </kb_search>`
	if ok, sample := DetectLeakedPseudoToolCall(bad1); !ok || sample == "" {
		t.Fatalf("expected leaked <kb_search\"> to be detected, got ok=%v sample=%q", ok, sample)
	}
	bad2 := `<tool_call>{"name":"web_search","arguments":{"query":"WeKnora"}}</tool_call>`
	if ok, _ := DetectLeakedPseudoToolCall(bad2); !ok {
		t.Fatalf("expected <tool_call> to be detected")
	}
	bad3 := `正在调用 <mcp__enterprise_mock_crm__query_order_status id="1"/>`
	if ok, _ := DetectLeakedPseudoToolCall(bad3); !ok {
		t.Fatalf("expected leaked <mcp__...> to be detected")
	}
	// Normal markdown answer and fenced XML examples must NOT trigger false positives
	good1 := "根据知识库检索结果，2022年比亚迪销量为 186 万辆 [1]。"
	if ok, s := DetectLeakedPseudoToolCall(good1); ok {
		t.Fatalf("unexpected false positive on normal reply: %q", s)
	}
	good2 := "示例配置如下：\n```xml\n<kb_search><query>demo</query></kb_search>\n```\n以上仅供参考。"
	if ok, s := DetectLeakedPseudoToolCall(good2); ok {
		t.Fatalf("fenced code block should not trigger pseudo-tool detector, got %q", s)
	}
	// Real DeepSeek V4.1 Flash DSML double-fullwidth-bar leak captured in vis-econ-03
	dsmlLeak := "<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name=\"kb_read_doc\">\n<｜｜DSML｜｜ parameter name=\"doc_id\" string=\"true\">doc-d79ea14e</｜｜DSML｜｜ parameter>\n<｜｜DSML｜｜ parameter name=\"start_chunk\" string=\"false\">36</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>"
	if ok, sample := DetectLeakedPseudoToolCall(dsmlLeak); !ok || sample == "" {
		t.Fatalf("expected DeepSeek DSML leak to be detected, got ok=%v sample=%q", ok, sample)
	}
	tcs := ParseLeakedDSMLToolCalls(dsmlLeak)
	if len(tcs) != 1 || tcs[0].Function.Name != "kb_read_doc" {
		t.Fatalf("expected 1 recovered kb_read_doc tool call, got %+v", tcs)
	}
	if !strings.Contains(tcs[0].Function.Arguments, `"doc_id":"doc-d79ea14e"`) || !strings.Contains(tcs[0].Function.Arguments, `"start_chunk":36`) {
		t.Fatalf("unexpected recovered DSML args: %s", tcs[0].Function.Arguments)
	}
	if stripped := StripLeakedPseudoToolMarkup("结论：49%。\n" + dsmlLeak); stripped != "结论：49%。" {
		t.Fatalf("expected DSML markup stripped cleanly, got %q", stripped)
	}
	if !ContainsStreamingPseudoToolMarker("正在检索中...\n<｜｜DSML") {
		t.Fatalf("expected streaming DSML prefix to be suppressed")
	}
	if ContainsStreamingPseudoToolMarker("正常自然语言回答，引用 [1] 且包含 3 < 5。") {
		t.Fatalf("unexpected false positive in streaming pseudo-tool detector")
	}

	// Real upstream gateway leak captured in finzh-09: `< calls will be here >` + `<original_code_invoke>`
	origCodeLeak := "< calls will be here >\n\n让我先在已关联的知识库中检索相关信息。\n\n<original_code_invoke>\n<name>kb_search</name>\n<parameter name=\"query\">华星智造 2025 年前五大客户 销售占比</parameter>\n</invoke>"
	if ok, sample := DetectLeakedPseudoToolCall(origCodeLeak); !ok || sample == "" {
		t.Fatalf("expected original_code_invoke leak to be detected, got ok=%v sample=%q", ok, sample)
	}
	if !ContainsStreamingPseudoToolMarker("< calls will be here >\n") {
		t.Fatalf("expected '< calls will be here >' streaming marker to be suppressed")
	}
	tcs2 := ParseLeakedDSMLToolCalls(origCodeLeak)
	if len(tcs2) != 1 || tcs2[0].Function.Name != "kb_search" || !strings.Contains(tcs2[0].Function.Arguments, "华星智造") {
		t.Fatalf("expected recovered kb_search from original_code_invoke, got %+v", tcs2)
	}
	if stripped2 := StripLeakedPseudoToolMarkup(origCodeLeak); strings.Contains(stripped2, "original_code_invoke") || strings.Contains(stripped2, "calls will be here") {
		t.Fatalf("expected original_code_invoke markup stripped cleanly, got %q", stripped2)
	}

	// Qwen/Hermes `<tool_call>{...}</tool_call>` leak recovery
	qwenLeak := "<tool_call>{\"name\":\"kb_search\",\"arguments\":{\"query\":\"SLA 99.95%\"}}</tool_call>"
	tcs3 := ParseLeakedDSMLToolCalls(qwenLeak)
	if len(tcs3) != 1 || tcs3[0].Function.Name != "kb_search" || !strings.Contains(tcs3[0].Function.Arguments, "SLA 99.95%") {
		t.Fatalf("expected recovered kb_search from <tool_call> JSON, got %+v", tcs3)
	}
}
