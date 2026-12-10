package drivers

import (
	"errors"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestFormatGroundingGuidance_DynamicTools(t *testing.T) {
	g1 := FormatGroundingGuidance([]string{"kb_search", "wiki_search"})
	if !strings.Contains(g1, "kb_search") || !strings.Contains(g1, "防提示词注入防火墙") {
		t.Fatalf("expected kb guidance and injection guard, got: %s", g1)
	}
	if strings.Contains(g1, "联网隐私红线") {
		t.Fatalf("should NOT include web privacy guidance when web_search is disabled")
	}

	g2 := FormatGroundingGuidance([]string{"kb_search", "web_search", "sandbox_bash"})
	if !strings.Contains(g2, "联网隐私红线") || !strings.Contains(g2, "交付物真实性核验") {
		t.Fatalf("expected web & sandbox guidance when enabled")
	}
}

func TestCompactInLoopMessages_TwoStage(t *testing.T) {
	bigTool := strings.Repeat("华东区销售数据明细记录一行内容。", 180) // ~2700 runes
	msgs := []*schema.Message{
		schema.SystemMessage("You are CorpDock enterprise agent."),
		schema.UserMessage("先帮我查 Q1 数据"),
		{Role: schema.Assistant, ToolCalls: []schema.ToolCall{{ID: "tc1", Function: schema.FunctionCall{Name: "data_analysis", Arguments: "{}"}}}},
		schema.ToolMessage(bigTool, "tc1", schema.WithToolName("data_analysis")),
		schema.AssistantMessage("Q1 数据已汇总完成。", nil),
		schema.UserMessage("再帮我查 Q2 数据"),
		{Role: schema.Assistant, ToolCalls: []schema.ToolCall{{ID: "tc2", Function: schema.FunctionCall{Name: "data_analysis", Arguments: "{}"}}}},
		schema.ToolMessage(bigTool, "tc2", schema.WithToolName("data_analysis")),
		schema.UserMessage("请基于 Q1 和 Q2 做最终对比"),
	}

	// Stage 1 trigger: prune old tool output (tc1), preserve recent tail (tc2)
	beforeToks := EstimateMessagesTokens(msgs)
	compacted1, st1 := CompactInLoopMessages(msgs, beforeToks-400)
	if !st1.Applied || st1.Stage != "tool_prune" || st1.PrunedTools < 1 || st1.TokensAfter >= st1.TokensBefore {
		t.Fatalf("expected stage 1 tool pruning savings, got %+v", st1)
	}
	if compacted1[0].Role != schema.System || !strings.Contains(compacted1[3].Content, "已按上下文预算压缩") {
		t.Fatalf("expected system preserved and tc1 pruned, got %q", compacted1[3].Content)
	}

	// Stage 2 aggressive trigger: fold old turns while preserving System prompt & latest user prompt
	compacted2, st2 := CompactInLoopMessages(msgs, 400)
	if !st2.Applied || st2.Stage != "history_fold" || st2.FoldedMsgs <= 0 {
		t.Fatalf("expected stage 2 history folding, got %+v", st2)
	}
	if compacted2[0].Role != schema.System || !strings.Contains(compacted2[1].Content, "<compacted_history_summary>") {
		t.Fatalf("expected compacted summary after system message, got %+v", compacted2[1])
	}
	if compacted2[len(compacted2)-1].Content != "请基于 Q1 和 Q2 做最终对比" {
		t.Fatalf("expected latest user prompt preserved, got %q", compacted2[len(compacted2)-1].Content)
	}
}

func TestSanitizeCitationMarkers(t *testing.T) {
	in := "依据制度[1]和条款[2]，严禁虚构[9]；查看链接[9](https://example.com)与代码：\n```python\nx = arr[9]\n```\n尾注[0]。"
	out, removed := SanitizeCitationMarkers(in, 2)
	if removed != 2 {
		t.Fatalf("expected 2 out-of-range markers removed ([9] and [0]), got %d in %q", removed, out)
	}
	if !strings.Contains(out, "[1]") || !strings.Contains(out, "[2]") || !strings.Contains(out, "[9](https://example.com)") || !strings.Contains(out, "arr[9]") {
		t.Fatalf("valid citations, markdown links, or code blocks were damaged: %q", out)
	}
	if strings.Contains(out, "虚构[9]") || strings.Contains(out, "尾注[0]") {
		t.Fatalf("invalid citations still present: %q", out)
	}
}

func TestIsContextOverflowError(t *testing.T) {
	if !IsContextOverflowError(errors.New("openai error: context_length_exceeded (max 128000)")) {
		t.Fatalf("expected overflow detection")
	}
	if IsContextOverflowError(errors.New("dial tcp timeout")) {
		t.Fatalf("should not misclassify network timeout as context overflow")
	}
}
