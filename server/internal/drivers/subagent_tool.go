package drivers

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
)

// IsSubagentSafeTool enforces strict read-only isolation and depth=1 non-recursion for delegated sub-agents.
// Sub-agents inherit the caller's exact department RBAC and KB bindings, and can NEVER execute code,
// write files/Wiki pages, call mutating MCP connectors, or spawn nested sub-agents.
func IsSubagentSafeTool(name string) bool {
	switch strings.TrimSpace(name) {
	case "kb_search", "kb_list_docs", "kb_read_doc", "kb_grep_chunks", "kb_chunk_snippet", "kb_graph_query",
		"wiki_list_spaces", "wiki_search", "wiki_read_page",
		"web_search", "web_fetch",
		"memory_search", "search_conversations",
		"sandbox_read_file", "sandbox_ls", "read_artifact", "read_chat_attachment":
		return true
	default:
		return false
	}
}

// filterSubagentTools keeps only strictly read-only, depth-1 tools from the parent agent's already-authorized tool list.
func filterSubagentTools(parentTools []*schema.ToolInfo) []*schema.ToolInfo {
	out := make([]*schema.ToolInfo, 0, len(parentTools))
	for _, t := range parentTools {
		if t != nil && IsSubagentSafeTool(t.Name) {
			out = append(out, t)
		}
	}
	return out
}

// runIsolatedSubagent executes a bounded read-only research/analysis subtask inside a clean,
// isolated context window (Claude Code / OpenHands subagent context-isolation pattern) and returns
// only a concise structured summary to keep the parent conversation context lean.
func (e *EinoAgentEngine) runIsolatedSubagent(
	ctx context.Context,
	req core.RunRequest,
	ag loadedAgent,
	lm loadedModel,
	userDepts []string,
	role string,
	task string,
	maxSteps int,
) (string, map[string]any) {
	role = strings.TrimSpace(role)
	if role == "" {
		role = "专项调研子助手"
	}
	task = strings.TrimSpace(task)
	if task == "" {
		return "delegate_subagent 需要明确的 task 调研任务描述", map[string]any{"ok": false}
	}
	if maxSteps < 2 {
		maxSteps = 4
	}
	if maxSteps > 5 {
		maxSteps = 5
	}
	if lm.APIKey == "" || lm.BaseURL == "" || lm.ModelID == "" {
		return "子专家委派需要已配置的对话模型", map[string]any{"ok": false}
	}

	subCtx, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()

	// Build strictly read-only tool subset (never includes delegate_subagent or mutating tools)
	subTools := filterSubagentTools(e.buildToolInfos(ag, nil))
	if req.EnableWebSearch != nil && !*req.EnableWebSearch {
		noWeb := make([]*schema.ToolInfo, 0, len(subTools))
		for _, t := range subTools {
			if t.Name != "web_search" && t.Name != "web_fetch" {
				noWeb = append(noWeb, t)
			}
		}
		subTools = noWeb
	}

	cm, err := openai.NewChatModel(subCtx, &openai.ChatModelConfig{
		BaseURL:    lm.BaseURL,
		APIKey:     lm.APIKey,
		Model:      lm.ModelID,
		HTTPClient: NewStreamingHTTPClient(),
	})
	if err != nil {
		return "初始化子专家模型失败: " + err.Error(), map[string]any{"ok": false}
	}
	if len(subTools) > 0 {
		if err := cm.BindTools(subTools); err != nil {
			return "绑定子专家只读工具失败: " + err.Error(), map[string]any{"ok": false}
		}
	}

	sys := fmt.Sprintf(
		"你是企业级专项调研子专家「%s」，运行在独立干净的只读上下文窗口中，负责帮主助手完成专项资料查阅与提炼。\n"+
			"规则：\n"+
			"1. 仅使用提供的只读工具收集确凿证据，严禁编造数据或条款。\n"+
			"2. 你最多有 %d 轮工具调研机会，请高效检索并在最后输出精炼、结构化的中文结论（含关键数据与文档出处），控制在 1200 字以内以便主助手快速吸收。",
		role, maxSteps,
	)

	subMsgs := []*schema.Message{
		schema.SystemMessage(sys),
		schema.UserMessage(task),
	}

	start := time.Now()
	stepsUsed := 0
	toolCalls := 0
	subPTok := 0
	subCTok := 0
	subCacheTok := 0
	finalAnswer := ""
	guard := NewToolLoopGuard(true)
	addUsage := func(msg *schema.Message) {
		if msg == nil || msg.ResponseMeta == nil || msg.ResponseMeta.Usage == nil {
			return
		}
		u := msg.ResponseMeta.Usage
		subPTok += u.PromptTokens
		subCTok += u.CompletionTokens
		subCacheTok += u.PromptTokenDetails.CachedTokens
	}

	for step := 1; step <= maxSteps; step++ {
		if subCtx.Err() != nil {
			break
		}
		stepsUsed = step
		resp, err := cm.Generate(subCtx, subMsgs)
		if err != nil || resp == nil {
			if finalAnswer == "" {
				return fmt.Sprintf("子专家「%s」调研超时或中断: %v", role, err), map[string]any{
					"ok": false, "role": role, "steps": stepsUsed, "tool_calls": toolCalls,
					"model": lm.ModelID, "prompt_tokens": subPTok, "completion_tokens": subCTok, "cached_tokens": subCacheTok,
				}
			}
			break
		}
		addUsage(resp)

		cleanText, _ := StripOrphanThinkTags(resp.Content)
		if len(resp.ToolCalls) == 0 {
			finalAnswer = strings.TrimSpace(cleanText)
			break
		}
		subMsgs = append(subMsgs, resp)

		for _, tc := range resp.ToolCalls {
			tName := tc.Function.Name
			tArgs := tc.Function.Arguments
			if !IsSubagentSafeTool(tName) {
				subMsgs = append(subMsgs, schema.ToolMessage("子专家仅允许调用只读工具，该工具已拒绝。", tc.ID, schema.WithToolName(tName)))
				continue
			}
			toolCalls++
			tOut, tMeta := e.executeTool(subCtx, req, ag, lm, nil, userDepts, tName, tArgs, nil)
			tOK := true
			if okv, exists := tMeta["ok"].(bool); exists && !okv {
				tOK = false
			}
			tOut, _ = TruncateToolOutput(tOut, 3500)
			if lg := guard.Record(tName, tArgs, tOK); lg.Triggered {
				tOut = tOut + "\n\n" + lg.Hint
			}
			subMsgs = append(subMsgs, schema.ToolMessage(tOut, tc.ID, schema.WithToolName(tName)))
		}
	}

	// If sub-agent hit step cap without final text, do one quick tool-free synthesis
	if finalAnswer == "" && subCtx.Err() == nil {
		if synthCM, sErr := openai.NewChatModel(subCtx, &openai.ChatModelConfig{
			BaseURL:    lm.BaseURL,
			APIKey:     lm.APIKey,
			Model:      lm.ModelID,
			HTTPClient: NewStreamingHTTPClient(),
		}); sErr == nil {
			synthMsgs := append(subMsgs, schema.UserMessage("请立即停止工具调用，直接基于以上检索到的证据输出精炼结构化调研结论。"))
			if sResp, gErr := synthCM.Generate(subCtx, synthMsgs); gErr == nil && sResp != nil {
				addUsage(sResp)
				finalAnswer, _ = StripOrphanThinkTags(sResp.Content)
				finalAnswer = strings.TrimSpace(finalAnswer)
			}
		}
	}
	if finalAnswer == "" {
		finalAnswer = "未检索到足够的新增证据，请主助手补充关键词或直接查阅原文。"
	}
	if r := []rune(finalAnswer); len(r) > 2800 {
		finalAnswer = string(r[:2800]) + "\n...(子专家报告已精简)"
	}

	durMS := time.Since(start).Milliseconds()
	out := fmt.Sprintf("【子专家调研汇报 · %s】（独立只读上下文 · %d 轮 · 调用 %d 次工具 · %dms）\n\n%s",
		role, stepsUsed, toolCalls, durMS, finalAnswer)
	return out, map[string]any{
		"ok":                true,
		"role":              role,
		"model":             lm.ModelID,
		"steps":             stepsUsed,
		"tool_calls":        toolCalls,
		"duration_ms":       durMS,
		"prompt_tokens":     subPTok,
		"completion_tokens": subCTok,
		"cached_tokens":     subCacheTok,
	}
}

// parseSubagentArgs safely extracts role, task, and max_steps from tool JSON arguments.
func parseSubagentArgs(raw string) (role, task string, maxSteps int) {
	var m map[string]any
	_ = json.Unmarshal([]byte(raw), &m)
	role, _ = m["role"].(string)
	task, _ = m["task"].(string)
	maxSteps = intFromAny(m["max_steps"], 4)
	return role, task, maxSteps
}
