package drivers

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/cloudwego/eino/schema"
)

// IsMutatingBuiltinTool returns true for built-in tools that execute code, modify sandbox files,
// mutate Living Wiki pages, or persist long-term user memories.
func IsMutatingBuiltinTool(toolName string) bool {
	switch strings.TrimSpace(toolName) {
	case "sandbox_bash", "sandbox_write_file", "sandbox_edit_file",
		"wiki_write_page", "wiki_replace_text", "wiki_rename_page",
		"memory_save":
		return true
	default:
		return false
	}
}

// ConfirmationDecision describes whether a tool or skill invocation must pause for human confirmation.
type ConfirmationDecision struct {
	Required   bool
	Kind       string // "builtin_tool" | "skill"
	TrustKey   string // key stored in sessions.trusted_tools when user clicks "Allow for this session"
	SkillSlug  string
	SkillName  string
	Reason     string
	ActionHint string
}

// SkillApprovalMeta is the minimal skill metadata needed to evaluate skill-level HITL confirmation.
type SkillApprovalMeta struct {
	Slug            string
	Name            string
	RequireApproval bool
	ApprovalPrompt  string
}

// EvaluateBuiltinConfirmation determines whether a built-in tool or skill invocation should pause
// for in-chat human confirmation before execution (Claude Code / Cline / OpenHands HITL model).
func EvaluateBuiltinConfirmation(
	agentPolicy string,
	runPermMode string,
	agentRequireTools []string,
	sessionTrusted []string,
	toolName string,
	argsJSON string,
	skills []SkillApprovalMeta,
) ConfirmationDecision {
	name := strings.TrimSpace(toolName)
	if name == "" || name == "ask_user" || name == "todo_write" {
		return ConfirmationDecision{}
	}

	// 1. Check Skill-level confirmation first (e.g., finance/production skills marked require_approval=true)
	if matchedSkill := matchApprovalSkill(name, argsJSON, skills); matchedSkill != nil {
		trustKey := "skill:" + matchedSkill.Slug
		if !slices.Contains(sessionTrusted, trustKey) {
			reason := strings.TrimSpace(matchedSkill.ApprovalPrompt)
			if reason == "" {
				reason = fmt.Sprintf("技能「%s」已配置执行前人工确认，请核对调用意图与参数后放行。", matchedSkill.Name)
			}
			return ConfirmationDecision{
				Required:   true,
				Kind:       "skill",
				TrustKey:   trustKey,
				SkillSlug:  matchedSkill.Slug,
				SkillName:  matchedSkill.Name,
				Reason:     reason,
				ActionHint: fmt.Sprintf("即将调用技能「%s」(%s)", matchedSkill.Name, name),
			}
		}
	}

	// Already whitelisted for this session -> skip confirmation
	if slices.Contains(sessionTrusted, name) {
		return ConfirmationDecision{}
	}

	// 2. Explicit per-Agent require_approval_tools checklist always pauses unless session-trusted
	if slices.Contains(agentRequireTools, name) {
		return ConfirmationDecision{
			Required:   true,
			Kind:       "builtin_tool",
			TrustKey:   name,
			Reason:     fmt.Sprintf("当前助手配置了工具 `%s` 执行前需人工确认。", name),
			ActionHint: fmt.Sprintf("等待确认执行工具 `%s`", name),
		}
	}

	// 3. Policy / session permission mode: confirm_writes pauses on all mutating built-in tools
	effectiveConfirmWrites := strings.EqualFold(strings.TrimSpace(runPermMode), "confirm_writes") ||
		(strings.EqualFold(strings.TrimSpace(agentPolicy), "confirm_writes") && !strings.EqualFold(strings.TrimSpace(runPermMode), "full_access"))

	if effectiveConfirmWrites && IsMutatingBuiltinTool(name) {
		return ConfirmationDecision{
			Required:   true,
			Kind:       "builtin_tool",
			TrustKey:   name,
			Reason:     fmt.Sprintf("当前处于「写入需确认」模式，执行变更类工具 `%s` 前需由你确认参数与影响。", name),
			ActionHint: fmt.Sprintf("等待确认写入操作 `%s`", name),
		}
	}

	return ConfirmationDecision{}
}

func matchApprovalSkill(toolName, argsJSON string, skills []SkillApprovalMeta) *SkillApprovalMeta {
	if len(skills) == 0 {
		return nil
	}
	if toolName == "skill_read_file" {
		var parsed struct {
			Slug string `json:"slug"`
		}
		if json.Unmarshal([]byte(argsJSON), &parsed) == nil && parsed.Slug != "" {
			for i := range skills {
				if skills[i].RequireApproval && strings.EqualFold(skills[i].Slug, strings.TrimSpace(parsed.Slug)) {
					return &skills[i]
				}
			}
		}
	}
	if toolName == "sandbox_bash" || toolName == "sandbox_read_file" {
		lowArgs := strings.ToLower(argsJSON)
		for i := range skills {
			if !skills[i].RequireApproval || skills[i].Slug == "" {
				continue
			}
			needle := "/skills/" + strings.ToLower(skills[i].Slug)
			if strings.Contains(lowArgs, needle) {
				return &skills[i]
			}
		}
	}
	return nil
}

// CanonicalJSONArgs normalizes JSON object key ordering so identical tool calls with differently
// ordered keys produce the exact same fingerprint (OpenClaw canonical tool-loop guard).
func CanonicalJSONArgs(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "{}"
	}
	var parsed any
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return trimmed
	}
	canon, err := json.Marshal(parsed)
	if err != nil {
		return trimmed
	}
	return string(canon)
}

// ToolLoopGuard prevents both failing retry loops AND succeeding identical-call infinite loops
// (combining OpenClaw's canonical identical-call guard with consecutive failure circuit breaking).
type ToolLoopGuard struct {
	enabled           bool
	sameSigTotal      map[string]int
	sameSigFailures   map[string]int
	consecutiveFailTn string
	consecutiveFailN  int
	lastSig           string
	consecutiveSameN  int
}

func NewToolLoopGuard(enabled bool) *ToolLoopGuard {
	return &ToolLoopGuard{
		enabled:         enabled,
		sameSigTotal:    map[string]int{},
		sameSigFailures: map[string]int{},
	}
}

type LoopGuardResult struct {
	Triggered   bool
	Severity    string // "" | "warn" | "break"
	RepeatCount int
	Hint        string
}

// Record inspects a completed tool call and returns a structured pivot/breaker hint if looping is detected.
func (g *ToolLoopGuard) Record(toolName, argsJSON string, ok bool) LoopGuardResult {
	if g == nil || !g.enabled {
		return LoopGuardResult{}
	}
	name := strings.TrimSpace(toolName)
	// Benign progress/interactive tools may legitimately be updated repeatedly
	if name == "todo_write" || name == "ask_user" {
		return LoopGuardResult{}
	}

	canon := CanonicalJSONArgs(argsJSON)
	sum := sha256.Sum256([]byte(name + "|" + canon))
	sig := hex.EncodeToString(sum[:8])

	g.sameSigTotal[sig]++
	if g.lastSig == sig {
		g.consecutiveSameN++
	} else {
		g.lastSig = sig
		g.consecutiveSameN = 1
	}

	if !ok {
		g.sameSigFailures[sig]++
		if g.consecutiveFailTn == name {
			g.consecutiveFailN++
		} else {
			g.consecutiveFailTn = name
			g.consecutiveFailN = 1
		}
		if g.sameSigFailures[sig] >= 2 {
			return LoopGuardResult{
				Triggered:   true,
				Severity:    "break",
				RepeatCount: g.sameSigFailures[sig],
				Hint:        fmt.Sprintf("【循环守卫熔断】工具 `%s` 使用相同参数已连续失败 %d 次，请立即停止重复相同调用；请调整参数、切换替代工具，或直接向用户说明当前限制。", name, g.sameSigFailures[sig]),
			}
		}
		if g.consecutiveFailN >= 4 {
			return LoopGuardResult{
				Triggered:   true,
				Severity:    "break",
				RepeatCount: g.consecutiveFailN,
				Hint:        fmt.Sprintf("【循环守卫熔断】工具 `%s` 已连续失败 %d 次，请停止重试并基于已有证据直接总结回答用户。", name, g.consecutiveFailN),
			}
		}
		return LoopGuardResult{}
	}

	// Reset failure streak on success, while still guarding against identical succeeding calls!
	g.consecutiveFailTn = ""
	g.consecutiveFailN = 0

	if g.sameSigTotal[sig] >= 4 || g.consecutiveSameN >= 3 {
		return LoopGuardResult{
			Triggered:   true,
			Severity:    "break",
			RepeatCount: max(g.sameSigTotal[sig], g.consecutiveSameN),
			Hint:        fmt.Sprintf("【循环守卫熔断】工具 `%s` 已被完全相同参数重复调用 %d 次且均已返回结果，禁止继续空转！请立即基于已有信息推进下一步或直接作答。", name, max(g.sameSigTotal[sig], g.consecutiveSameN)),
		}
	}
	if g.sameSigTotal[sig] == 2 {
		return LoopGuardResult{
			Triggered:   true,
			Severity:    "warn",
			RepeatCount: 2,
			Hint:        fmt.Sprintf("【循环守卫提示】工具 `%s` 已使用相同参数调用 2 次，结果已在上文返回；除非数据已更新，否则请切换参数或直接进入结论阶段。", name),
		}
	}
	return LoopGuardResult{}
}

// isHighDensityProtectedTool returns true for synthesis/plan tools whose outputs are already dense
// and should not be prematurely folded by Stage 1 anti-context-rot pruning.
func isHighDensityProtectedTool(name string) bool {
	switch strings.TrimSpace(name) {
	case "delegate_subagent", "todo_write", "ask_user":
		return true
	default:
		return false
	}
}

// PruneStaleToolMessages proactively folds oversized tool outputs older than the most recent
// keepRecentToolMsgs tool messages (Cline/Claude-Code style anti-context-rot pruning).
// High-density synthesis & plan tools (delegate_subagent, todo_write, ask_user) receive a higher ceiling.
// It returns a shallow copy of the slice without mutating the original messages.
func PruneStaleToolMessages(msgs []*schema.Message, keepRecentToolMsgs int) ([]*schema.Message, int) {
	if keepRecentToolMsgs < 2 {
		keepRecentToolMsgs = 2
	}
	toolIndices := make([]int, 0, 8)
	for i, m := range msgs {
		if m != nil && m.Role == schema.Tool {
			toolIndices = append(toolIndices, i)
		}
	}
	if len(toolIndices) <= keepRecentToolMsgs {
		return msgs, 0
	}
	pruneCut := len(toolIndices) - keepRecentToolMsgs
	pruneSet := make(map[int]bool, pruneCut)
	for _, idx := range toolIndices[:pruneCut] {
		pruneSet[idx] = true
	}

	out := make([]*schema.Message, len(msgs))
	pruned := 0
	for i, m := range msgs {
		if m != nil && pruneSet[i] {
			runes := []rune(m.Content)
			if isHighDensityProtectedTool(m.ToolName) {
				if len(runes) > 4000 {
					cp := *m
					head := strings.TrimSpace(string(runes[:1200]))
					tail := strings.TrimSpace(string(runes[len(runes)-400:]))
					cp.Content = fmt.Sprintf("%s\n\n…[上下文裁剪已适度压缩较早 %s 摘要，原长 %d 字符]…\n\n%s", head, m.ToolName, len(runes), tail)
					out[i] = &cp
					pruned++
					continue
				}
			} else if len(runes) > 950 {
				cp := *m
				head := strings.TrimSpace(string(runes[:340]))
				cp.Content = fmt.Sprintf("%s\n\n…[上下文裁剪已折叠较早工具输出，原长 %d 字符；关键信息已在后续推理中消化，如需复核请重新调用]", head, len(runes))
				out[i] = &cp
				pruned++
				continue
			}
		}
		out[i] = m
	}
	return out, pruned
}

// SystemPromptSections groups system prompt components strictly from MOST-STATIC to LEAST-STATIC
// so LLM providers (DeepSeek / OpenAI / Qwen / Anthropic) maximize automatic KV-cache prefix reuse
// across turns and across employees sharing the same Agent.
type SystemPromptSections struct {
	BasePrompt        string // 1. Static per Agent
	GroundingGuidance string // 2. Static per Agent toolset
	LanguageRule      string // 3. Globally static
	SkillsBlock       string // 4. Static per Agent mounted Skills
	KnowledgeProfile  string // 5. Semi-static per Department RBAC
	UserMemories      string // 6. Per-user long-term memories
	PinnedRules       string // 7. Per-session /pin instructions
	TurnOverrides     string // 8. Per-turn @mentions & thinking effort
}

// AssembleSystemPromptSections concatenates non-empty sections in strict KV-cache-friendly order.
func AssembleSystemPromptSections(s SystemPromptSections) string {
	var sb strings.Builder
	for _, part := range []string{
		s.BasePrompt,
		s.GroundingGuidance,
		s.LanguageRule,
		s.SkillsBlock,
		s.KnowledgeProfile,
		s.UserMemories,
		s.PinnedRules,
		s.TurnOverrides,
	} {
		if part != "" {
			sb.WriteString(part)
		}
	}
	return sb.String()
}

// InferModelContextWindow returns a sensible default context window size (in tokens)
// for common 2025/2026 enterprise & local models when capabilities.max_context_tokens is unset.
func InferModelContextWindow(modelID string) int {
	m := strings.ToLower(strings.TrimSpace(modelID))
	switch {
	case strings.Contains(m, "gemini-2.5"), strings.Contains(m, "gemini-2.0"), strings.Contains(m, "gemini-1.5"), strings.Contains(m, "gpt-4.1"):
		return 1000000
	case strings.Contains(m, "deepseek-v4"), strings.Contains(m, "claude-4"), strings.Contains(m, "claude-sonnet-4"), strings.Contains(m, "claude-opus-4"), strings.Contains(m, "claude-3-7"), strings.Contains(m, "claude-3.7"), strings.Contains(m, "claude-3-5"), strings.Contains(m, "claude-3.5"), strings.Contains(m, "gpt-5"), strings.Contains(m, "o3"), strings.Contains(m, "o4"), strings.Contains(m, "kimi-k2"), strings.Contains(m, "moonshot-v1-128k"):
		return 200000
	case strings.Contains(m, "deepseek"), strings.Contains(m, "qwen"), strings.Contains(m, "glm-4"), strings.Contains(m, "gpt-4o"), strings.Contains(m, "doubao"), strings.Contains(m, "hunyuan"), strings.Contains(m, "ernie"):
		return 128000
	case strings.Contains(m, "llama3"), strings.Contains(m, "mistral"), strings.Contains(m, "gemma"), strings.Contains(m, "phi"):
		return 32768
	default:
		return 128000
	}
}

// ShouldInjectStepBudgetNotice returns true on the final autonomous loop turn of a multi-step
// run (maxSteps >= 4) when at least one tool output already exists in the message history,
// allowing the model to gracefully synthesize its final answer instead of wasting the last step.
func ShouldInjectStepBudgetNotice(step, maxSteps int, msgs []*schema.Message) bool {
	if maxSteps < 4 || step != maxSteps {
		return false
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i] != nil && msgs[i].Role == schema.Tool {
			return true
		}
	}
	return false
}

// BuildStepBudgetNotice produces a concise, KV-cache-safe tail reminder for the final loop step.
func BuildStepBudgetNotice(step, maxSteps int) string {
	return fmt.Sprintf(
		"<runtime_budget>\n当前已进入本轮任务的最后 1 个自主步骤（第 %d / %d 步）。请优先基于已掌握的工具证据直接给出清晰、结构化、实事求是的最终答复；除非极度必要，请勿再发起低价值重复查询。\n</runtime_budget>",
		step, maxSteps,
	)
}
