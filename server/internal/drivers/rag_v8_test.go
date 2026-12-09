package drivers

import (
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestFAQHashAndNegativeQuestionAntiMatch(t *testing.T) {
	h1 := FAQContentHash("如何申请加班打车报销？", []string{"加班打车怎么报", "晚上回家打车"}, []string{"21:30后可实报实销"})
	h2 := FAQContentHash("如何申请加班打车报销", []string{"晚上回家打车", "加班打车怎么报？"}, []string{"21:30后可实报实销"})
	if h1 != h2 {
		t.Fatalf("expected identical dedup hash after normalization, got %s vs %s", h1, h2)
	}

	embedText := BuildFAQEmbeddingText("如何申请加班打车报销", []string{"晚上回家打车"}, []string{"21:30后实报"})
	if strings.Contains(embedText, "周末私人打车") {
		t.Fatalf("negative question must never be embedded")
	}

	negs := []string{"周末私人打车能报销吗", "出差去机场打车标准"}
	if !MatchesNegativeQuestion("周末私人打车能报销吗？", negs) {
		t.Fatalf("expected exact negative question to be suppressed")
	}
	if MatchesNegativeQuestion("加班到晚上十点打车怎么报销", negs) {
		t.Fatalf("valid positive query must NOT be suppressed by negative questions")
	}
}

func TestCleanHTMLToMarkdownAndCustomSeparator(t *testing.T) {
	raw := `<html><head><title>企坞费用规范</title><style>.a{color:red}</style><script>alert(1)</script></head>
	<body><h1>第一章 报销标准</h1><p>一线城市住宿上限 600 元。</p><ul><li>需提供增值税专票</li></ul></body></html>`
	title, md := CleanHTMLToMarkdown(raw)
	if title != "企坞费用规范" {
		t.Fatalf("expected title 企坞费用规范, got %q", title)
	}
	if strings.Contains(md, "alert(1)") || strings.Contains(md, "color:red") {
		t.Fatalf("script/style leaked into markdown: %s", md)
	}
	if !strings.Contains(md, "# 第一章 报销标准") || !strings.Contains(md, "一线城市住宿上限 600 元") {
		t.Fatalf("expected clean markdown content, got: %s", md)
	}

	chunks, _, _ := ChunkWithCustomSeparator("rules.md", "第一条 考勤规则\n---\n第二条 报销规则\n---\n第三条 审批规则", "---", 600, 50)
	if len(chunks) != 3 {
		t.Fatalf("expected 3 chunks split by ---, got %d", len(chunks))
	}
}

func TestExtractKnowledgeGraphDeterministicAndQueryRewriteTrigger(t *testing.T) {
	md := "# 差旅报销规范\n**一线城市住宿**：需提前在 OA 提交出差审批。\n一线城市住宿上限为 600元，餐补标准为 120元。"
	ents, rels := ExtractKnowledgeGraphDeterministic("kb-1", "doc-1", "travel.md", md)
	if len(ents) < 3 || len(rels) < 2 {
		t.Fatalf("expected extracted entities & relations, got %d ents, %d rels", len(ents), len(rels))
	}

	hist := []*schema.Message{schema.UserMessage("上海出差住宿标准是多少？"), schema.AssistantMessage("600元/晚", nil)}
	if !NeedsQueryRewrite("那二线城市呢？", hist) {
		t.Fatalf("expected follow-up query to trigger rewrite")
	}
	if NeedsQueryRewrite("请问2026年公司最新的完整差旅报销住宿餐补交通审批全流程规范是什么", hist) {
		t.Fatalf("standalone full question should not force rewrite")
	}
}
