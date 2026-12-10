package drivers

import (
	"strings"
	"testing"
)

func TestRepairToolJSONDetail(t *testing.T) {
	// 1. Valid JSON passes untouched
	out, trunc := RepairToolJSONDetail(`{"query":"差旅标准","top_k":5}`)
	if trunc || out != `{"query":"差旅标准","top_k":5}` {
		t.Fatalf("unexpected valid repair: out=%q trunc=%v", out, trunc)
	}

	// 2. Trailing comma + invalid regex backslash escape repaired safely (not truncated)
	args, trunc, err := ParseToolArgsResilient(`{"pattern":"INV-\d{4}\.pdf","limit":5,}`)
	if err != nil || trunc {
		t.Fatalf("expected safe repair, got err=%v trunc=%v", err, trunc)
	}
	if args["pattern"] != `INV-\d{4}\.pdf` {
		t.Fatalf("unexpected pattern: %v", args["pattern"])
	}

	// 3. Extra concatenated top-level JSON trimmed cleanly
	args2, trunc2, err2 := ParseToolArgsResilient(`{"query":"Eino"}{"query":"Eino"}`)
	if err2 != nil || trunc2 || args2["query"] != "Eino" {
		t.Fatalf("expected trimmed first object, got args=%v trunc=%v err=%v", args2, trunc2, err2)
	}

	// 4. Truncated mid-string JSON MUST be refused
	_, trunc3, err3 := ParseToolArgsResilient(`{"path":"report.md","content":"hello unfinished`)
	if !trunc3 || err3 == nil {
		t.Fatalf("expected truncated refusal, got trunc=%v err=%v", trunc3, err3)
	}
}

func TestTruncateToolOutputHeadTail(t *testing.T) {
	raw := strings.Repeat("A", 800) + strings.Repeat("M", 2000) + strings.Repeat("Z", 600)
	out, truncated := TruncateToolOutput(raw, 1000)
	if !truncated {
		t.Fatal("expected truncation")
	}
	if !strings.HasPrefix(out, strings.Repeat("A", 100)) {
		t.Fatal("expected head preserved")
	}
	if !strings.HasSuffix(out, strings.Repeat("Z", 100)) {
		t.Fatal("expected tail preserved")
	}
	if !strings.Contains(out, "头尾保留策略省略中间") {
		t.Fatalf("missing truncation marker in %q", out)
	}
}

func TestStripOrphanThinkTags(t *testing.T) {
	clean, think := StripOrphanThinkTags("<think>先检索再核对</think>\n\n最终结论：一线城市 550 元/晚。")
	if think != "先检索再核对" {
		t.Fatalf("unexpected think: %q", think)
	}
	if clean != "最终结论：一线城市 550 元/晚。" {
		t.Fatalf("unexpected clean: %q", clean)
	}
}

func TestToolFailureTrackerLoopBreaker(t *testing.T) {
	tr := NewToolFailureTracker()
	if _, brk := tr.Record("web_fetch", `{"url":"http://bad"}`, false); brk {
		t.Fatal("first failure should not trip breaker")
	}
	hint, brk := tr.Record("web_fetch", `{"url":"http://bad"}`, false)
	if !brk || !strings.Contains(hint, "系统熔断提示") {
		t.Fatalf("second identical failure should trip breaker, got brk=%v hint=%q", brk, hint)
	}
	// Success resets consecutive tool counter
	if _, brk := tr.Record("kb_search", `{"query":"ok"}`, true); brk {
		t.Fatal("success should not trip breaker")
	}
}

func TestParallelSafeToolClassification(t *testing.T) {
	if !CanExecuteTurnInParallel([]string{"kb_search", "wiki_search", "kb_grep_chunks"}) {
		t.Fatalf("expected pure read-only batch to be parallel-safe")
	}
	if CanExecuteTurnInParallel([]string{"kb_search"}) {
		t.Fatalf("single tool should not take parallel batch path")
	}
	for _, unsafeBatch := range [][]string{
		{"kb_search", "wiki_write_page"},
		{"kb_search", "sandbox_bash"},
		{"kb_search", "ask_user"},
		{"kb_search", "mcp__erp__update_price"},
		{"memory_search", "memory_save"},
	} {
		if CanExecuteTurnInParallel(unsafeBatch) {
			t.Fatalf("expected batch %v to stay strictly sequential", unsafeBatch)
		}
	}
}
