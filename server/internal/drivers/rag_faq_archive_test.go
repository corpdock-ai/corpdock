package drivers

import (
	"strings"
	"testing"
)

func TestFAQNegativeQuestionAntiMatchAndEmbeddingIsolation(t *testing.T) {
	stdQ := "北京出差住宿报销标准是多少？"
	simQs := []string{"一线城市出差住酒店上限", "去北京出差能报多少钱酒店"}
	negQs := []string{"海外出差住宿标准是多少", "外派驻场租房补贴标准"}
	answers := []string{"北京、上海、广州、深圳住宿标准上限为 550 元/晚，需提供增值税发票。"}

	// 1. Critical WeKnora invariant: negative_questions must NEVER leak into indexed embedding text!
	embedTxt := BuildFAQEmbeddingText(stdQ, simQs, answers)
	for _, neg := range negQs {
		if strings.Contains(embedTxt, neg) {
			t.Fatalf("negative question %q must NEVER appear in FAQ embedding text:\n%s", neg, embedTxt)
		}
	}
	if !strings.Contains(embedTxt, "550 元/晚") || !strings.Contains(embedTxt, "一线城市出差住酒店上限") {
		t.Fatalf("expected standard answer and similar questions in embedding text, got:\n%s", embedTxt)
	}

	// 2. Negative-question suppression: exact, punctuation-insensitive, and substantial containment must match
	shouldBlock := []string{
		"海外出差住宿标准是多少？",
		"请问一下海外出差住宿标准是多少啊",
		"外派驻场租房补贴标准怎么算",
	}
	for _, q := range shouldBlock {
		if !MatchesNegativeQuestion(q, negQs) {
			t.Fatalf("expected query %q to be suppressed by negative_questions %v", q, negQs)
		}
	}

	// 3. Normal legitimate queries must NOT be suppressed
	shouldAllow := []string{
		"北京出差住宿标准是多少？",
		"去上海出差住酒店最多报销多少钱",
		"出差餐补一天多少",
	}
	for _, q := range shouldAllow {
		if MatchesNegativeQuestion(q, negQs) {
			t.Fatalf("expected legitimate query %q NOT to be suppressed by %v", q, negQs)
		}
	}

	// 4. Deterministic SHA-256 content hash regardless of similar_questions order or punctuation
	h1 := FAQContentHash("北京出差住宿标准？", []string{"A问法", "B问法"}, answers)
	h2 := FAQContentHash("北京出差住宿标准", []string{"b问法!", "a问法"}, answers)
	if h1 != h2 {
		t.Fatalf("expected order/punctuation-invariant FAQContentHash, got %s vs %s", h1, h2)
	}
}

func TestCleanHTMLToMarkdownSanitization(t *testing.T) {
	raw := `<!doctype html><html><head><title>企业采购规范</title><script>alert("xss")</script><style>.x{color:red}</style></head>
<body><h1>采购审批流程</h1><p>5000 元以下由行政部直采。</p><ul><li>提交申请</li><li>财务复核</li></ul></body></html>`
	title, md := CleanHTMLToMarkdown(raw)
	if title != "企业采购规范" {
		t.Fatalf("unexpected title: %q", title)
	}
	if strings.Contains(md, "alert") || strings.Contains(md, "color:red") {
		t.Fatalf("script/style leaked into markdown: %s", md)
	}
	if !strings.Contains(md, "# 采购审批流程") || !strings.Contains(md, "5000 元以下由行政部直采") {
		t.Fatalf("expected clean headings and body, got:\n%s", md)
	}
}
