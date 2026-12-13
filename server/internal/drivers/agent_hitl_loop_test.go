package drivers

import (
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestEvaluateBuiltinConfirmationPrecedence(t *testing.T) {
	skills := []SkillApprovalMeta{
		{Slug: "finance-audit", Name: "财务报销核验", RequireApproval: true, ApprovalPrompt: "涉及财务敏感核验，请确认后继续。"},
		{Slug: "daily-brief", Name: "日常简报", RequireApproval: false},
	}

	// 1. Skill requiring approval triggers confirmation on skill_read_file
	d1 := EvaluateBuiltinConfirmation("auto_safe", "default_safe", nil, nil, "skill_read_file", `{"slug":"finance-audit","path":"SKILL.md"}`, skills)
	if !d1.Required || d1.Kind != "skill" || d1.TrustKey != "skill:finance-audit" || !strings.Contains(d1.Reason, "财务敏感核验") {
		t.Fatalf("expected skill confirmation, got %+v", d1)
	}

	// 2. Skill confirmation skipped once trusted for session
	d2 := EvaluateBuiltinConfirmation("auto_safe", "default_safe", nil, []string{"skill:finance-audit"}, "skill_read_file", `{"slug":"finance-audit","path":"SKILL.md"}`, skills)
	if d2.Required {
		t.Fatalf("trusted skill should not prompt again, got %+v", d2)
	}

	// 3. Skill script executed via sandbox_bash triggers skill confirmation
	d3 := EvaluateBuiltinConfirmation("auto_safe", "default_safe", nil, nil, "sandbox_bash", `{"command":"python3 /workspace/skills/finance-audit/scripts/run.py"}`, skills)
	if !d3.Required || d3.Kind != "skill" || d3.SkillSlug != "finance-audit" {
		t.Fatalf("expected sandbox_bash skill script confirmation, got %+v", d3)
	}

	// 4. confirm_writes mode blocks mutating tools but allows read-only tools
	d4 := EvaluateBuiltinConfirmation("confirm_writes", "default_safe", nil, nil, "sandbox_bash", `{"command":"ls -la"}`, nil)
	if !d4.Required || d4.Kind != "builtin_tool" || d4.TrustKey != "sandbox_bash" {
		t.Fatalf("confirm_writes should require confirmation on sandbox_bash, got %+v", d4)
	}
	d5 := EvaluateBuiltinConfirmation("confirm_writes", "default_safe", nil, nil, "kb_search", `{"query":"报销"}`, nil)
	if d5.Required {
		t.Fatalf("read-only kb_search must NOT trigger confirmation in confirm_writes, got %+v", d5)
	}

	// 5. Explicit per-Agent require_approval_tools always prompts until session-trusted
	d6 := EvaluateBuiltinConfirmation("auto_safe", "default_safe", []string{"wiki_write_page"}, nil, "wiki_write_page", `{"slug":"ops"}`, nil)
	if !d6.Required || d6.Kind != "builtin_tool" {
		t.Fatalf("explicit require_approval_tools should require confirmation, got %+v", d6)
	}
	d7 := EvaluateBuiltinConfirmation("auto_safe", "default_safe", []string{"wiki_write_page"}, []string{"wiki_write_page"}, "wiki_write_page", `{"slug":"ops"}`, nil)
	if d7.Required {
		t.Fatalf("session-trusted builtin tool should not prompt again, got %+v", d7)
	}

	// 6. Runtime confirm_writes override in chat composer works even when agent policy is auto_safe
	d8 := EvaluateBuiltinConfirmation("auto_safe", "confirm_writes", nil, nil, "sandbox_write_file", `{"path":"a.py"}`, nil)
	if !d8.Required || d8.Kind != "builtin_tool" {
		t.Fatalf("chat confirm_writes mode should require confirmation on sandbox_write_file, got %+v", d8)
	}
}

func TestToolLoopGuardCanonicalIdenticalAndFailureBreaking(t *testing.T) {
	g := NewToolLoopGuard(true)

	// Identical JSON args with different key ordering must be canonicalized
	r1 := g.Record("kb_search", `{"query":"北京住宿","top_k":5}`, true)
	if r1.Triggered {
		t.Fatalf("first call must not trigger guard: %+v", r1)
	}
	r2 := g.Record("kb_search", `{"top_k":5,"query":"北京住宿"}`, true)
	if !r2.Triggered || r2.Severity != "warn" || r2.RepeatCount != 2 {
		t.Fatalf("second identical canonical call should warn, got %+v", r2)
	}
	r3 := g.Record("kb_search", `{"query":"北京住宿","top_k":5}`, true)
	if !r3.Triggered || r3.Severity != "break" || r3.RepeatCount != 3 {
		t.Fatalf("third consecutive identical call should circuit-break, got %+v", r3)
	}

	// Repeated failing calls break on 2nd failure
	g2 := NewToolLoopGuard(true)
	if g2.Record("database_query", `{"sql":"SELECT * FROM bad"}`, false).Triggered {
		t.Fatal("first failure should not break")
	}
	rf2 := g2.Record("database_query", `{"sql":"SELECT * FROM bad"}`, false)
	if !rf2.Triggered || rf2.Severity != "break" {
		t.Fatalf("second identical failure should break, got %+v", rf2)
	}

	// Disabled guard never triggers
	gOff := NewToolLoopGuard(false)
	for i := 0; i < 6; i++ {
		if gOff.Record("kb_search", `{"query":"x"}`, false).Triggered {
			t.Fatal("disabled loop guard must never trigger")
		}
	}
}

func TestPruneStaleToolMessages(t *testing.T) {
	big := strings.Repeat("这是很长的工具返回数据内容。", 120)
	msgs := []*schema.Message{
		schema.SystemMessage("sys"),
		schema.UserMessage("hello"),
		schema.ToolMessage(big, "c1", schema.WithToolName("kb_search")),
		schema.ToolMessage("short output", "c2", schema.WithToolName("kb_list_docs")),
		schema.ToolMessage(big, "c3", schema.WithToolName("sandbox_read_file")),
		schema.ToolMessage(big, "c4", schema.WithToolName("sandbox_bash")),
		schema.ToolMessage(big, "c5", schema.WithToolName("kb_read_doc")),
		schema.ToolMessage(big, "c6", schema.WithToolName("web_fetch")),
	}
	pruned, count := PruneStaleToolMessages(msgs, 4)
	if count != 1 {
		t.Fatalf("expected exactly 1 stale oversized tool msg pruned (c1), got %d", count)
	}
	if !strings.Contains(pruned[2].Content, "上下文裁剪已折叠较早工具输出") {
		t.Fatalf("expected c1 to be folded, got len=%d", len(pruned[2].Content))
	}
	// Latest 4 tool outputs (c3..c6) must remain 100% verbatim
	if pruned[4].Content != big || pruned[7].Content != big {
		t.Fatal("recent tool outputs must remain verbatim")
	}
	// Original message must not be mutated
	if msgs[2].Content != big {
		t.Fatal("original message slice must not be mutated")
	}
}

func TestAssembleSystemPromptSections_StaticBeforeDynamicOrder(t *testing.T) {
	base := SystemPromptSections{
		BasePrompt:        "BASE_AGENT_PROMPT",
		GroundingGuidance: "\nGROUNDING_RULES",
		LanguageRule:      "\nLANG_RULE",
		SkillsBlock:       "\nSKILLS_STATIC_BLOCK",
		KnowledgeProfile:  "\nDEPT_KB_PROFILE",
		UserMemories:      "\nUSER_A_MEMORY",
		PinnedRules:       "\nSESSION_PINNED_RULE",
		TurnOverrides:     "\nTURN_MENTION_OVERRIDE",
	}
	gotA := AssembleSystemPromptSections(base)

	// Verify strict most-static -> least-static ordering (Skills MUST precede UserMemories & PinnedRules)
	order := []string{
		"BASE_AGENT_PROMPT",
		"GROUNDING_RULES",
		"LANG_RULE",
		"SKILLS_STATIC_BLOCK",
		"DEPT_KB_PROFILE",
		"USER_A_MEMORY",
		"SESSION_PINNED_RULE",
		"TURN_MENTION_OVERRIDE",
	}
	prev := -1
	for _, marker := range order {
		idx := strings.Index(gotA, marker)
		if idx <= prev {
			t.Fatalf("marker %q expected after index %d, got %d", marker, prev, idx)
		}
		prev = idx
	}

	// Verify two different users on the same agent share an identical static prefix through SkillsBlock
	userB := base
	userB.UserMemories = "\nUSER_B_MEMORY"
	userB.PinnedRules = "\nOTHER_PINNED"
	userB.TurnOverrides = ""
	gotB := AssembleSystemPromptSections(userB)
	cut := strings.Index(gotA, "\nDEPT_KB_PROFILE")
	if gotA[:cut] != gotB[:cut] {
		t.Fatalf("expected identical static KV-cache prefix across users on the same agent")
	}
}

func TestSkillApprovalOverridesAutoAllAndTruncateUTF8Safe(t *testing.T) {
	skills := []SkillApprovalMeta{
		{Slug: "payroll-export", Name: "薪酬导出", RequireApproval: true, ApprovalPrompt: "涉及全员薪酬敏感数据，必须人工放行"},
	}
	// Even under auto_all, an explicit skill require_approval gate MUST still pause!
	dec := EvaluateBuiltinConfirmation("auto_all", "full_access", nil, nil, "skill_read_file", `{"slug":"payroll-export","path":"SKILL.md"}`, skills)
	if !dec.Required || dec.Kind != "skill" || !strings.Contains(dec.Reason, "全员薪酬") {
		t.Fatalf("skill require_approval must still prompt under auto_all/full_access, got %+v", dec)
	}

	// TruncateToolOutput preserves head+tail cleanly on large UTF-8 Chinese text
	bigZH := "开头关键结论：" + strings.Repeat("差旅报销规范条款明细", 300) + "结尾最终总额：98,500元"
	out, truncated := TruncateToolOutput(bigZH, 400)
	if !truncated {
		t.Fatal("expected oversized Chinese output to be truncated")
	}
	if !strings.HasPrefix(out, "开头关键结论：") || !strings.Contains(out, "结尾最终总额：98,500元") {
		t.Fatalf("expected head+tail preservation, got: %s", out)
	}
	// Ensure EstimateTextTokens increases monotonically with input size
	shortTok := EstimateTextTokens("你好")
	longTok := EstimateTextTokens(bigZH)
	if shortTok <= 0 || longTok <= shortTok*10 {
		t.Fatalf("unexpected token estimates: short=%d long=%d", shortTok, longTok)
	}
}

func TestToolLoopGuardConsecutiveFailureStreakAcrossDistinctArgs(t *testing.T) {
	g := NewToolLoopGuard(true)
	for i := 1; i <= 3; i++ {
		res := g.Record("sandbox_bash", `{"command":"fail_`+string(rune('0'+i))+`"}`, false)
		if i == 3 && res.Severity == "break" {
			t.Fatalf("3 distinct failures should not hard-break yet, got %+v", res)
		}
	}
	r4 := g.Record("sandbox_bash", `{"command":"fail_4"}`, false)
	if !r4.Triggered || r4.Severity != "break" || r4.RepeatCount != 4 {
		t.Fatalf("4th consecutive failure on same tool should hard-break, got %+v", r4)
	}
}

func TestInferModelContextWindow(t *testing.T) {
	cases := []struct {
		model string
		want  int
	}{
		{"deepseek-v4.1-flash", 200000},
		{"claude-sonnet-4-20250514", 200000},
		{"gemini-2.5-pro", 1000000},
		{"gpt-4.1-mini", 1000000},
		{"qwen3-max", 128000},
		{"deepseek-chat", 128000},
		{"llama3:8b", 32768},
		{"unknown-custom-model", 128000},
	}
	for _, tc := range cases {
		if got := InferModelContextWindow(tc.model); got != tc.want {
			t.Fatalf("InferModelContextWindow(%q) = %d, want %d", tc.model, got, tc.want)
		}
	}
}

func TestPruneStaleToolMessagesProtectsSubagentAndTodo(t *testing.T) {
	subBrief := "子专家精炼调研结论：" + strings.Repeat("一线城市住宿上限550元，餐补100元。", 80) // ~1500 runes
	noisyKB := "冗长原文切片：" + strings.Repeat("历史制度附录明细内容。", 120)             // ~1300 runes
	msgs := []*schema.Message{
		schema.SystemMessage("sys"),
		schema.ToolMessage(subBrief, "c1", schema.WithToolName("delegate_subagent")),
		schema.ToolMessage(noisyKB, "c2", schema.WithToolName("kb_search")),
		schema.ToolMessage("recent-1", "c3", schema.WithToolName("kb_search")),
		schema.ToolMessage("recent-2", "c4", schema.WithToolName("kb_search")),
	}
	out, pruned := PruneStaleToolMessages(msgs, 2)
	if pruned != 1 {
		t.Fatalf("expected exactly 1 pruned message (kb_search only), got %d", pruned)
	}
	if out[1].Content != subBrief {
		t.Fatalf("delegate_subagent 1500-rune synthesis must NOT be prematurely pruned")
	}
	if !strings.Contains(out[2].Content, "上下文裁剪已折叠") {
		t.Fatalf("stale noisy kb_search output should be pruned, got %q", out[2].Content)
	}
}

func TestStepBudgetSoftLandingNotice(t *testing.T) {
	noTools := []*schema.Message{schema.SystemMessage("sys"), schema.UserMessage("hi")}
	withTool := []*schema.Message{
		schema.SystemMessage("sys"),
		schema.UserMessage("调研制度"),
		schema.ToolMessage("北京住宿上限 550 元", "tc-1"),
	}
	if ShouldInjectStepBudgetNotice(1, 12, withTool) {
		t.Fatalf("step 1 should not trigger budget notice")
	}
	if ShouldInjectStepBudgetNotice(3, 3, withTool) {
		t.Fatalf("maxSteps < 4 should not trigger budget notice")
	}
	if ShouldInjectStepBudgetNotice(12, 12, noTools) {
		t.Fatalf("history without tool outputs should not trigger budget notice")
	}
	if !ShouldInjectStepBudgetNotice(12, 12, withTool) {
		t.Fatalf("final step with tool history should trigger soft-landing budget notice")
	}
	notice := BuildStepBudgetNotice(12, 12)
	if !strings.Contains(notice, "12 / 12") || !strings.Contains(notice, "<runtime_budget>") {
		t.Fatalf("unexpected budget notice: %q", notice)
	}
}

func TestHITLConfirmationAndCanonicalArgsEdgeCases(t *testing.T) {
	// Empty / planning tools never require confirmation
	if EvaluateBuiltinConfirmation("confirm_writes", "confirm_writes", []string{"todo_write"}, nil, "todo_write", "{}", nil).Required {
		t.Fatalf("todo_write must never block on confirmation")
	}
	if EvaluateBuiltinConfirmation("confirm_writes", "confirm_writes", nil, nil, "", "{}", nil).Required {
		t.Fatalf("empty tool name must not require confirmation")
	}
	// full_access overrides agent confirm_writes policy (when tool is not in explicit require list)
	if EvaluateBuiltinConfirmation("confirm_writes", "full_access", nil, nil, "sandbox_bash", `{"command":"ls"}`, nil).Required {
		t.Fatalf("full_access run mode should bypass agent confirm_writes policy")
	}
	// Default skill prompt fallback when ApprovalPrompt is blank, triggered via sandbox_bash path
	skills := []SkillApprovalMeta{
		{Slug: "ignored-off", Name: "免确认技能", RequireApproval: false},
		{Slug: "finance-close", Name: "财务月结技能", RequireApproval: true, ApprovalPrompt: ""},
	}
	dec := EvaluateBuiltinConfirmation("auto_safe", "default_safe", nil, nil, "sandbox_bash", `{"command":"python3 /skills/finance-close/run.py"}`, skills)
	if !dec.Required || dec.Kind != "skill" || !strings.Contains(dec.Reason, "财务月结技能") {
		t.Fatalf("expected skill confirmation via sandbox_bash /skills/ path with default prompt, got %+v", dec)
	}
	// CanonicalJSONArgs edge cases: empty & malformed JSON
	if CanonicalJSONArgs("   ") != "{}" {
		t.Fatalf("expected {} for blank args")
	}
	if CanonicalJSONArgs("{not-json") != "{not-json" {
		t.Fatalf("expected raw trimmed fallback for malformed JSON")
	}
	if CanonicalJSONArgs(`{"b":2,"a":1}`) != CanonicalJSONArgs(`{"a":1,"b":2}`) {
		t.Fatalf("expected canonical JSON key sorting")
	}
	// PruneStaleToolMessages with keepLastN <= 0 falls back safely without panic
	msgs := []*schema.Message{
		schema.SystemMessage("sys"),
		schema.ToolMessage(strings.Repeat("甲", 1200), "c1", schema.WithToolName("kb_search")),
		schema.ToolMessage("short", "c2", schema.WithToolName("kb_search")),
	}
	pruned, cnt := PruneStaleToolMessages(msgs, 0)
	if len(pruned) != len(msgs) || cnt < 0 {
		t.Fatalf("unexpected prune result len=%d cnt=%d", len(pruned), cnt)
	}
}
