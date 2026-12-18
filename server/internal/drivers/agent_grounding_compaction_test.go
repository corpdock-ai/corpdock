package drivers

import (
	"errors"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestFormatGroundingGuidance_DynamicTools(t *testing.T) {
	g1 := FormatGroundingGuidance([]string{"kb_search", "wiki_search"})
	if !strings.Contains(g1, "kb_search") || !strings.Contains(g1, "防提示词注入防火墙") || !strings.Contains(g1, "前提与否定词严格核验") || !strings.Contains(g1, "多跳桥接实体追查") || !strings.Contains(g1, "does not support the premise") {
		t.Fatalf("expected kb guidance, premise guard, zero-fact guard, ircot guard, and injection guard, got: %s", g1)
	}
	if strings.Contains(g1, "联网隐私红线") {
		t.Fatalf("should NOT include web privacy guidance when web_search is disabled")
	}

	g2 := FormatGroundingGuidance([]string{"kb_search", "web_search", "sandbox_bash"})
	if !strings.Contains(g2, "联网隐私红线") || !strings.Contains(g2, "交付物真实性核验") {
		t.Fatalf("expected web & sandbox guidance when enabled")
	}
	if !isEnglishDominantPrompt("Does LLaMA-1 apply QK-Norm?") {
		t.Fatalf("expected English question to be detected as English-dominant")
	}
	if isEnglishDominantPrompt("请查询 QK-Norm 在 LLaMA-1 中的使用情况") {
		t.Fatalf("expected mixed Chinese question NOT to be English-dominant")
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

func TestCompactUsedCitations_PrunesAndRenumbers(t *testing.T) {
	cits := []map[string]any{
		{"index": 1, "chunk_id": "c1", "title": "产品使用说明.md", "heading_path": "认证方式"},
		{"index": 2, "chunk_id": "c2", "title": "产品使用说明.md", "heading_path": "背景"},
		{"index": 3, "chunk_id": "c3", "title": "产品使用说明.md", "heading_path": "概述"},
		{"index": 4, "chunk_id": "c4", "title": "产品使用说明.md", "heading_path": "安装"},
		{"index": 5, "chunk_id": "c5", "title": "产品使用说明.md", "heading_path": "403 排查"},
		{"index": 6, "chunk_id": "c6", "title": "产品使用说明.md", "heading_path": "附录"},
	}

	// Sparse citations [1] and [5], plus protected inline code, fenced code, and markdown link
	in := "服务端建议用 API Key [1]。若返回 403 检查白名单 [5]。代码 `arr[5]` 与链接 [5](https://example.com) 保持不变。\n```go\n_ = list[5]\n```\n再次引用 [来源 5] 和 [1, 5]。"
	out, kept := CompactUsedCitations(in, cits)
	if len(kept) != 2 {
		t.Fatalf("expected 2 compacted citations, got %d", len(kept))
	}
	if kept[0]["chunk_id"] != "c1" || kept[0]["index"] != 1 {
		t.Fatalf("expected c1 as index 1, got %+v", kept[0])
	}
	if kept[1]["chunk_id"] != "c5" || kept[1]["index"] != 2 {
		t.Fatalf("expected c5 as index 2, got %+v", kept[1])
	}
	if !strings.Contains(out, "API Key [1]。") || !strings.Contains(out, "检查白名单 [2]。") {
		t.Fatalf("expected [1] and [5] renumbered to [1] and [2], got: %q", out)
	}
	if !strings.Contains(out, "`arr[5]`") || !strings.Contains(out, "[5](https://example.com)") || !strings.Contains(out, "list[5]") {
		t.Fatalf("code or markdown link was mutated: %q", out)
	}
	if !strings.Contains(out, "再次引用 [2] 和 [1, 2]。") {
		t.Fatalf("expected multi/prefix citations compacted cleanly, got: %q", out)
	}
	// Idempotency check
	out2, kept2 := CompactUsedCitations(out, kept)
	if out2 != out || len(kept2) != 2 {
		t.Fatalf("expected idempotent compaction, got %q (%d)", out2, len(kept2))
	}
	// Original slice must not be mutated
	if cits[4]["index"] != 5 {
		t.Fatalf("original citation slice was mutated in-place")
	}
}

func TestCompactUsedCitations_FallbackWhenUncited(t *testing.T) {
	cits := []map[string]any{
		{"index": 1, "chunk_id": "c1", "title": "doc.md"},
		{"index": 2, "chunk_id": "c2", "title": "doc.md"},
	}
	in := "这里直接总结了制度结论，没有写角标。"
	out, kept := CompactUsedCitations(in, cits)
	if out != in || len(kept) != 2 {
		t.Fatalf("expected uncited fallback to preserve all citations, got %q (%d)", out, len(kept))
	}
}

func TestMergeSubstantialDraftIfNeeded(t *testing.T) {
	longReport := strings.Repeat("这是完整的 2026 年度培训升级与预算分析报告正文内容，包含详细数据与来源引用。", 12) // ~450+ runes
	wrap149 := "已将本轮升级要点存入长期记忆（id=mem-98c10910），下次会话会自动带入。如需我进一步① 生成 2026 升级立项方案（含预算分录与 8 周排期）、② 把本调研写入企业 Wiki 活文档留档，或 ③ 对研发实战营做一版「可验证任务集」评分门控设计，告诉我即可继续。"

	// Case 1: memory_save tail tool followed by 149-rune confirmation -> MUST rescue full report!
	merged := MergeSubstantialDraftIfNeeded(longReport, wrap149, []string{"memory_save"})
	if !strings.Contains(merged, longReport) || !strings.Contains(merged, wrap149) {
		t.Fatalf("expected substantial draft to be rescued before memory_save wrap-up, got len=%d", len([]rune(merged)))
	}

	// Case 2: non-bookkeeping tool followed by huge ratio drop (>=3x, <320 runes) -> rescues draft
	merged2 := MergeSubstantialDraftIfNeeded(strings.Repeat(longReport, 2), wrap149, []string{"kb_search"})
	if !strings.Contains(merged2, "2026 年度培训升级与预算分析报告") {
		t.Fatalf("expected ratio guard to rescue long draft before short wrap-up")
	}

	// Case 3: finalOut already repeats the full report -> MUST NOT duplicate
	alreadyFull := longReport + "\n\n补充完毕。"
	notDup := MergeSubstantialDraftIfNeeded(longReport, alreadyFull, []string{"memory_save"})
	if notDup != alreadyFull {
		t.Fatalf("should NOT duplicate report when finalOut already contains it")
	}

	// Case 4: finalOut is a full independent rewrite (>=480 runes) -> MUST NOT prepend stale draft
	fullRewrite := strings.Repeat("这是经过补充检索后重新撰写的全新完整报告，包含所有最新核验数据与财务指标。", 15)
	keptRewrite := MergeSubstantialDraftIfNeeded(longReport, fullRewrite, []string{"memory_save"})
	if keptRewrite != fullRewrite {
		t.Fatalf("should preserve full rewrite without prepending old draft")
	}
}
