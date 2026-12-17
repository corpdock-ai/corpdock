package drivers

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"github.com/cloudwego/eino/schema"
)

const DefaultToolOutputMaxRunes = 16000

// Lock-free telemetry counters for upstream LLM transient retry visibility (/metrics).
var (
	llmRetriesTotal        atomic.Int64
	llmRetrySucceededTotal atomic.Int64
	llmRetryExhaustedTotal atomic.Int64
)

// LLMRetryStats holds cumulative upstream LLM retry metrics for Prometheus / diagnostics.
type LLMRetryStats struct {
	RetriesTotal   int64 `json:"retries_total"`
	SucceededTotal int64 `json:"succeeded_total"`
	ExhaustedTotal int64 `json:"exhausted_total"`
}

// SnapshotLLMRetryStats returns a point-in-time snapshot of LLM retry counters.
func SnapshotLLMRetryStats() LLMRetryStats {
	return LLMRetryStats{
		RetriesTotal:   llmRetriesTotal.Load(),
		SucceededTotal: llmRetrySucceededTotal.Load(),
		ExhaustedTotal: llmRetryExhaustedTotal.Load(),
	}
}

// IsRetryableLLMError distinguishes transient upstream network/rate-limit/5xx blips
// from permanent client/auth/model errors (400/401/403/404) that must fail fast.
func IsRetryableLLMError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	msg := strings.ToLower(err.Error())
	// Permanent client/config errors MUST NOT be retried
	for _, perm := range []string{
		"status code: 400", "status 400", "http 400", "bad request",
		"status code: 401", "status 401", "http 401", "unauthorized", "invalid_api_key", "incorrect api key",
		"status code: 403", "status 403", "http 403", "forbidden",
		"status code: 404", "status 404", "http 404", "model_not_found", "does not exist",
		"insufficient_quota", "content_filter", "context_length_exceeded", "maximum context length",
	} {
		if strings.Contains(msg, perm) {
			return false
		}
	}
	// Transient upstream / network errors eligible for bounded exponential backoff
	for _, trans := range []string{
		"429", "rate limit", "rate_limit", "too many requests",
		"status code: 500", "status 500", "http 500", "internal server error",
		"status code: 502", "status 502", "http 502", "bad gateway",
		"status code: 503", "status 503", "http 503", "service unavailable", "overloaded",
		"status code: 504", "status 504", "http 504", "gateway timeout",
		"connection reset", "broken pipe", "unexpected eof", "eof",
		"tls handshake timeout", "i/o timeout", "temporary failure", "server closed idle connection",
		"timeout awaiting response headers", "no such host", "server misbehaving", "network is unreachable",
	} {
		if strings.Contains(msg, trans) {
			return true
		}
	}
	return false
}

// RetryWithBackoff executes fn up to (1 + maxRetries) times when IsRetryableLLMError(err) holds,
// respecting ctx cancellation immediately during exponential backoff waits.
func RetryWithBackoff[T any](
	ctx context.Context,
	maxRetries int,
	baseDelay time.Duration,
	fn func(attempt int) (T, error),
	onRetry func(attempt int, delay time.Duration, err error),
) (T, error) {
	if maxRetries < 0 {
		maxRetries = 0
	}
	if baseDelay <= 0 {
		baseDelay = 500 * time.Millisecond
	}
	var zero T
	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if attempt > 0 {
			delay := baseDelay << (attempt - 1)
			if delay > 6*time.Second {
				delay = 6 * time.Second
			}
			llmRetriesTotal.Add(1)
			if onRetry != nil {
				onRetry(attempt, delay, lastErr)
			}
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return zero, ctx.Err()
			case <-timer.C:
			}
		}
		res, err := fn(attempt)
		if err == nil {
			if attempt > 0 {
				llmRetrySucceededTotal.Add(1)
			}
			return res, nil
		}
		lastErr = err
		if !IsRetryableLLMError(err) || attempt == maxRetries {
			if attempt > 0 && IsRetryableLLMError(err) {
				llmRetryExhaustedTotal.Add(1)
			}
			return zero, err
		}
	}
	return zero, lastErr
}

// NewStreamingHTTPClient returns an HTTP client tuned for long-running LLM SSE streams:
// Timeout is intentionally 0 so active token streams are never aborted at an arbitrary wall-clock cutoff
// (unlike http.Client{Timeout: 90s}, which kills multi-minute reasoning & tool-use turns mid-body).
// Handshake and response-header timeouts still protect against dead upstreams.
func NewStreamingHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 0,
		Transport: &http.Transport{
			Proxy: http.ProxyFromEnvironment,
			DialContext: (&net.Dialer{
				Timeout:   15 * time.Second,
				KeepAlive: 30 * time.Second,
			}).DialContext,
			ForceAttemptHTTP2:     true,
			MaxIdleConns:          64,
			MaxIdleConnsPerHost:   32,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   15 * time.Second,
			ResponseHeaderTimeout: 90 * time.Second,
			ExpectContinueTimeout: 2 * time.Second,
		},
	}
}

// RepairToolJSONDetail repairs common LLM tool-argument JSON glitches while distinguishing
// safe formatting fixes from truncated payloads (unterminated strings or unbalanced brackets).
// When truncated == true, callers MUST reject execution instead of running half-written args.
func RepairToolJSONDetail(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "{}", false
	}
	if s[0] != '{' {
		if strings.Contains(s, ":") {
			s = "{" + s + "}"
		} else {
			return s, false
		}
	}
	s = fixInvalidJSONEscapes(s)
	s = trimAfterFirstJSONObject(s)
	s = fixJSONTrailingCommas(s)
	return checkAndBalanceJSON(s)
}

func fixInvalidJSONEscapes(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 8)
	inStr := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !inStr {
			if c == '"' {
				inStr = true
			}
			b.WriteByte(c)
			continue
		}
		if c == '"' {
			inStr = false
			b.WriteByte(c)
			continue
		}
		if c == '\\' && i+1 < len(s) {
			next := s[i+1]
			switch next {
			case '"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u':
				b.WriteByte(c)
				b.WriteByte(next)
				i++
			default:
				// Double-escape regex/path backslashes such as \d, \., \+, \w
				b.WriteString(`\\`)
				b.WriteByte(next)
				i++
			}
			continue
		}
		b.WriteByte(c)
	}
	return b.String()
}

func trimAfterFirstJSONObject(s string) string {
	depth := 0
	inStr := false
	esc := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inStr {
			if esc {
				esc = false
				continue
			}
			if c == '\\' {
				esc = true
				continue
			}
			if c == '"' {
				inStr = false
			}
			continue
		}
		switch c {
		case '"':
			inStr = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return s[:i+1]
			}
		}
	}
	return s
}

var trailingCommaRe = regexp.MustCompile(`,\s*([}\]])`)

func fixJSONTrailingCommas(s string) string {
	// Only clean trailing commas safely outside strings via a lightweight pass
	var b strings.Builder
	b.Grow(len(s))
	inStr := false
	esc := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inStr {
			b.WriteByte(c)
			if esc {
				esc = false
			} else if c == '\\' {
				esc = true
			} else if c == '"' {
				inStr = false
			}
			continue
		}
		if c == '"' {
			inStr = true
			b.WriteByte(c)
			continue
		}
		if c == ',' {
			j := i + 1
			for j < len(s) && (s[j] == ' ' || s[j] == '\t' || s[j] == '\n' || s[j] == '\r') {
				j++
			}
			if j < len(s) && (s[j] == '}' || s[j] == ']') {
				continue
			}
		}
		b.WriteByte(c)
	}
	_ = trailingCommaRe
	return b.String()
}

func checkAndBalanceJSON(s string) (string, bool) {
	var stack []byte
	inStr := false
	esc := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inStr {
			if esc {
				esc = false
			} else if c == '\\' {
				esc = true
			} else if c == '"' {
				inStr = false
			}
			continue
		}
		switch c {
		case '"':
			inStr = true
		case '{':
			stack = append(stack, '}')
		case '[':
			stack = append(stack, ']')
		case '}', ']':
			if len(stack) > 0 && stack[len(stack)-1] == c {
				stack = stack[:len(stack)-1]
			}
		}
	}
	truncated := inStr || len(stack) > 0
	if !truncated {
		return s, false
	}
	var b strings.Builder
	b.WriteString(s)
	if inStr {
		if esc {
			b.WriteByte('\\')
		}
		b.WriteByte('"')
	}
	for i := len(stack) - 1; i >= 0; i-- {
		b.WriteByte(stack[i])
	}
	return b.String(), true
}

// ParseToolArgsResilient unmarshals tool JSON arguments with safe automatic repair,
// refusing truncated payloads so partial writes/queries never execute silently.
func ParseToolArgsResilient(raw string) (map[string]any, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return map[string]any{}, false, nil
	}
	var args map[string]any
	if err := json.Unmarshal([]byte(trimmed), &args); err == nil {
		if args == nil {
			args = map[string]any{}
		}
		return args, false, nil
	}
	repaired, truncated := RepairToolJSONDetail(trimmed)
	if truncated {
		return nil, true, fmt.Errorf("工具调用参数 JSON 在流式传输中被截断，拒绝执行残缺参数，请重新完整生成工具调用")
	}
	if err := json.Unmarshal([]byte(repaired), &args); err != nil {
		return nil, false, fmt.Errorf("工具调用参数 JSON 解析失败: %w", err)
	}
	if args == nil {
		args = map[string]any{}
	}
	return args, false, nil
}

// TruncateToolOutput caps oversized tool output using a 60% head / 40% tail window
// so errors, tracebacks, and final summary rows at the tail remain intact.
func TruncateToolOutput(s string, maxRunes int) (string, bool) {
	if maxRunes <= 0 {
		maxRunes = DefaultToolOutputMaxRunes
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s, false
	}
	headLen := (maxRunes * 60) / 100
	tailLen := maxRunes - headLen
	if headLen < 100 {
		headLen = maxRunes / 2
		tailLen = maxRunes - headLen
	}
	omitted := len(runes) - headLen - tailLen
	notice := fmt.Sprintf("\n\n... [输出过长，已按头尾保留策略省略中间 %d 字符以保护上下文；如需查看局部请精准过滤或分页读取] ...\n\n", omitted)
	return string(runes[:headLen]) + notice + string(runes[len(runes)-tailLen:]), true
}

var orphanThinkBlockRe = regexp.MustCompile(`(?is)<think>(.*?)</think>`)

// StripOrphanThinkTags removes leaked <think>...</think> reasoning tags (and dangling unclosed
// trailing <think> blocks caused by max_tokens truncation) from assistant answers and returns
// the extracted reasoning separately for the Thinking accordion.
func StripOrphanThinkTags(text string) (clean string, think string) {
	lower := strings.ToLower(text)
	if !strings.Contains(lower, "<think>") {
		return text, ""
	}
	var thinks []string
	matches := orphanThinkBlockRe.FindAllStringSubmatch(text, -1)
	for _, m := range matches {
		if len(m) > 1 && strings.TrimSpace(m[1]) != "" {
			thinks = append(thinks, strings.TrimSpace(m[1]))
		}
	}
	cleaned := orphanThinkBlockRe.ReplaceAllString(text, "")
	// Handle dangling unclosed <think>... block (e.g. reasoning model hit max_tokens before </think>)
	if idx := strings.Index(strings.ToLower(cleaned), "<think>"); idx >= 0 {
		dangling := strings.TrimSpace(cleaned[idx+len("<think>"):])
		if dangling != "" {
			thinks = append(thinks, dangling)
		}
		cleaned = cleaned[:idx]
	}
	return strings.TrimSpace(cleaned), strings.Join(thinks, "\n\n")
}

var (
	fencedCodeBlockRe   = regexp.MustCompile("(?s)```.*?```")
	pseudoToolCallRe    = regexp.MustCompile(`(?i)(?:<\s*/?\s*[|｜]+\s*DSML\s*[|｜]+|<\s*(?:tool_call|function_calls|original_code_invoke|original_name|calls\s+will\s+be\s+here|invoke(?:\s+name=|\s*>)|function=|kb_search|kb_read_doc|kb_list_docs|web_search|sandbox_bash|sandbox_write_file|sandbox_read_file|sandbox_ls|generate_image|wiki_search|wiki_read_page|mcp__[a-z0-9_]+)[\s>"'/]|<\|tool_calls_begin\|>)`)
	dsmlInvokeRe        = regexp.MustCompile(`(?is)<\s*[|｜]+\s*DSML\s*[|｜]+\s*invoke\s+name="([^"]+)"[^>]*>(.*?)</\s*[|｜]+\s*DSML\s*[|｜]+\s*invoke\s*>`)
	dsmlParamRe         = regexp.MustCompile(`(?is)<\s*[|｜]+\s*DSML\s*[|｜]+\s*parameter\s+name="([^"]+)"(?:\s+string="(true|false)")?[^>]*>(.*?)</\s*[|｜]+\s*DSML\s*[|｜]+\s*parameter\s*>`)
	xmlCodeInvokeRe     = regexp.MustCompile(`(?is)<\s*(?:original_code_invoke|invoke)(?:\s+name="([^"]+)")?[^>]*>(.*?)</\s*(?:original_code_invoke|invoke)\s*>`)
	xmlNameTagRe        = regexp.MustCompile(`(?is)<\s*(?:name|original_name)\s*>([^<]+)</\s*(?:name|original_name)\s*>`)
	xmlParamTagRe       = regexp.MustCompile(`(?is)<\s*parameter\s+name="([^"]+)"(?:\s+string="(true|false)")?[^>]*>(.*?)</\s*parameter\s*>`)
	jsonToolCallBlockRe = regexp.MustCompile(`(?is)<\s*tool_call\s*>\s*(\{.*?\})\s*</\s*tool_call\s*>`)
	dsmlAnyBlockRe      = regexp.MustCompile(`(?is)<\s*[|｜]+\s*DSML\s*[|｜]+\s*(?:function_)?calls\s*>.*?(?:</\s*[|｜]+\s*DSML\s*[|｜]+\s*(?:function_)?calls\s*>|$)`)
	dsmlTagLineRe       = regexp.MustCompile(`(?is)</?\s*[|｜]+\s*DSML\s*[|｜]+[^>]*>`)
	xmlPseudoBlockRe    = regexp.MustCompile(`(?is)<\s*(?:original_code_invoke|function_calls|tool_call)\b[^>]*>.*?(?:</\s*(?:original_code_invoke|invoke|function_calls|tool_call)\s*>|$)`)
	xmlPseudoTagRe      = regexp.MustCompile(`(?is)<\s*(?:calls\s+will\s+be\s+here|/??\s*original_name|/??\s*original_code_invoke|/??\s*parameter\b|/??\s*invoke\b)[^>]*>`)
)

// ParseLeakedDSMLToolCalls recovers structured Eino schema.ToolCalls when upstream models/gateways
// occasionally emit native DSML XML (`<｜｜DSML｜｜ invoke name="...">`), `<original_code_invoke>` XML,
// or `<tool_call>{...}</tool_call>` JSON inside plain text instead of OpenAI tool_calls JSON.
func ParseLeakedDSMLToolCalls(text string) []schema.ToolCall {
	if !strings.Contains(text, "<") {
		return nil
	}
	outsideCode := fencedCodeBlockRe.ReplaceAllString(text, " ")
	var out []schema.ToolCall

	parseParams := func(re *regexp.Regexp, body string) map[string]any {
		args := map[string]any{}
		for _, pm := range re.FindAllStringSubmatch(body, -1) {
			pName := strings.TrimSpace(pm[1])
			pStrFlag := strings.ToLower(strings.TrimSpace(pm[2]))
			pVal := strings.TrimSpace(pm[3])
			if pName == "" {
				continue
			}
			if pStrFlag == "false" {
				var parsed any
				if json.Unmarshal([]byte(pVal), &parsed) == nil {
					args[pName] = parsed
					continue
				}
			}
			args[pName] = pVal
		}
		return args
	}

	// 1. DeepSeek native DSML invoke blocks
	if strings.Contains(strings.ToUpper(outsideCode), "DSML") {
		for _, m := range dsmlInvokeRe.FindAllStringSubmatch(outsideCode, -1) {
			name := strings.TrimSpace(m[1])
			if name == "" {
				continue
			}
			argBytes, _ := json.Marshal(parseParams(dsmlParamRe, m[2]))
			out = append(out, schema.ToolCall{
				ID:   fmt.Sprintf("dsml-recovered-%d", len(out)+1),
				Type: "function",
				Function: schema.FunctionCall{
					Name:      name,
					Arguments: string(argBytes),
				},
			})
		}
	}

	// 2. Gateway/model `<original_code_invoke><name>...</name><parameter name="...">...</parameter></invoke>` blocks
	if len(out) == 0 {
		for _, m := range xmlCodeInvokeRe.FindAllStringSubmatch(outsideCode, -1) {
			name := strings.TrimSpace(m[1])
			body := m[2]
			if name == "" {
				if nm := xmlNameTagRe.FindStringSubmatch(body); len(nm) > 1 {
					name = strings.TrimSpace(nm[1])
				}
			}
			if name == "" {
				continue
			}
			argBytes, _ := json.Marshal(parseParams(xmlParamTagRe, body))
			out = append(out, schema.ToolCall{
				ID:   fmt.Sprintf("xml-recovered-%d", len(out)+1),
				Type: "function",
				Function: schema.FunctionCall{
					Name:      name,
					Arguments: string(argBytes),
				},
			})
		}
	}

	// 3. Qwen/Hermes `<tool_call>{"name":"...", "arguments":{...}}</tool_call>` blocks
	if len(out) == 0 {
		for _, m := range jsonToolCallBlockRe.FindAllStringSubmatch(outsideCode, -1) {
			var obj struct {
				Name      string `json:"name"`
				Arguments any    `json:"arguments"`
			}
			if json.Unmarshal([]byte(m[1]), &obj) == nil && strings.TrimSpace(obj.Name) != "" {
				var argStr string
				switch v := obj.Arguments.(type) {
				case string:
					argStr = v
				default:
					if b, err := json.Marshal(v); err == nil && string(b) != "null" {
						argStr = string(b)
					} else {
						argStr = "{}"
					}
				}
				out = append(out, schema.ToolCall{
					ID:   fmt.Sprintf("tc-recovered-%d", len(out)+1),
					Type: "function",
					Function: schema.FunctionCall{
						Name:      strings.TrimSpace(obj.Name),
						Arguments: argStr,
					},
				})
			}
		}
	}

	return out
}

// StripLeakedPseudoToolMarkup removes raw DeepSeek DSML blocks, `<original_code_invoke>`, `<tool_call>`,
// and dangling pseudo-tool tags from assistant prose so internal markup never leaks to end users.
func StripLeakedPseudoToolMarkup(text string) string {
	if strings.TrimSpace(text) == "" {
		return text
	}
	cleaned := dsmlAnyBlockRe.ReplaceAllString(text, "")
	cleaned = dsmlTagLineRe.ReplaceAllString(cleaned, "")
	cleaned = xmlPseudoBlockRe.ReplaceAllString(cleaned, "")
	cleaned = xmlPseudoTagRe.ReplaceAllString(cleaned, "")
	return strings.TrimSpace(cleaned)
}

// DetectLeakedPseudoToolCall catches malformed pseudo-XML tool call markup that some OpenAI-compatible
// models occasionally emit in plain assistant text (e.g. `<kb_search"><query>...</query></kb_search>`)
// instead of structured native tool_calls. Fenced code blocks are ignored to prevent false positives.
func DetectLeakedPseudoToolCall(text string) (bool, string) {
	if strings.TrimSpace(text) == "" || !strings.Contains(text, "<") {
		return false, ""
	}
	outsideCode := fencedCodeBlockRe.ReplaceAllString(text, " ")
	m := pseudoToolCallRe.FindString(outsideCode)
	if m == "" {
		return false, ""
	}
	return true, strings.TrimSpace(m)
}

// ContainsStreamingPseudoToolMarker detects early token prefixes of leaked DSML / pseudo-XML tool calls
// during incremental streaming so raw markup is immediately suppressed from EventMessageDelta.
func ContainsStreamingPseudoToolMarker(accumulated string) bool {
	if accumulated == "" {
		return false
	}
	low := strings.ToLower(accumulated)
	if strings.Contains(accumulated, "<｜") || strings.Contains(accumulated, "｜DSML｜") ||
		strings.Contains(accumulated, "|DSML|") || strings.Contains(accumulated, "<|DSML") ||
		strings.Contains(low, "<function_calls") || strings.Contains(low, "<tool_call") ||
		strings.Contains(low, "<original_code_invoke") || strings.Contains(low, "<original_name") ||
		strings.Contains(low, "< calls will be here") {
		return true
	}
	leaked, _ := DetectLeakedPseudoToolCall(accumulated)
	return leaked
}

// ToolFailureTracker prevents infinite failing tool retry loops by spotting repeated
// identical failing calls or sustained consecutive failures of the same tool.
type ToolFailureTracker struct {
	sameSigFailures map[string]int
	consecutiveTool string
	consecutiveCnt  int
}

func NewToolFailureTracker() *ToolFailureTracker {
	return &ToolFailureTracker{sameSigFailures: map[string]int{}}
}

func (t *ToolFailureTracker) Record(toolName, argsJSON string, ok bool) (hint string, shouldBreak bool) {
	if ok {
		t.consecutiveTool = ""
		t.consecutiveCnt = 0
		return "", false
	}
	sum := sha256.Sum256([]byte(toolName + "|" + strings.TrimSpace(argsJSON)))
	sig := hex.EncodeToString(sum[:8])
	t.sameSigFailures[sig]++
	if t.consecutiveTool == toolName {
		t.consecutiveCnt++
	} else {
		t.consecutiveTool = toolName
		t.consecutiveCnt = 1
	}
	if t.sameSigFailures[sig] >= 2 {
		return fmt.Sprintf("【系统熔断提示】工具 `%s` 使用相同参数已连续失败 %d 次，请勿重复相同调用；请改换参数、改用替代工具，或如实向用户说明当前权限/环境限制。", toolName, t.sameSigFailures[sig]), true
	}
	if t.consecutiveCnt >= 4 {
		return fmt.Sprintf("【系统熔断提示】工具 `%s` 已连续失败 %d 次，请停止重试该工具并基于已有证据直接总结回答用户。", toolName, t.consecutiveCnt), true
	}
	return "", false
}

// IsParallelSafeTool returns true strictly for pure read-only, stateless tools that can run
// concurrently when a model emits multiple tool calls in a single ReAct turn.
// Mutating, sandbox-stateful, HITL approval, or interactive tools always stay strictly sequential.
func IsParallelSafeTool(name string) bool {
	switch strings.TrimSpace(name) {
	case "kb_search", "kb_grep_chunks", "kb_list_docs", "kb_read_doc", "kb_chunk_snippet", "kb_graph_query",
		"wiki_list_spaces", "wiki_search", "wiki_read_page",
		"memory_search", "search_conversations",
		"web_search", "web_fetch", "browser_browse",
		"read_artifact", "read_chat_attachment", "skill_read_file", "database_query", "delegate_subagent":
		return true
	default:
		return false
	}
}

// CanExecuteTurnInParallel returns true when a turn has 2+ tool calls and EVERY call is pure read-only.
func CanExecuteTurnInParallel(toolCalls []string) bool {
	if len(toolCalls) < 2 {
		return false
	}
	for _, n := range toolCalls {
		if !IsParallelSafeTool(n) {
			return false
		}
	}
	return true
}
