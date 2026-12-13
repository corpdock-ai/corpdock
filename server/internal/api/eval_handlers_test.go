package api

import (
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestCollectEvalEventsCapturesHITLApprovalAndScores(t *testing.T) {
	ch := make(chan core.AgentEvent, 4)
	ch <- core.AgentEvent{
		Type:    core.EventToolCall,
		Content: "kb_search",
	}
	ch <- core.AgentEvent{
		Type:    core.EventApprovalRequired,
		Content: "调用敏感薪资技能前需管理员确认",
		Metadata: map[string]any{
			"approval_id":   "apr-eval-001",
			"approval_kind": "skill",
			"tool_name":     "skill_read_file",
		},
	}
	ch <- core.AgentEvent{
		Type: core.EventDone,
		Metadata: map[string]any{
			"model":        "deepseek-v4.1-flash",
			"total_tokens": 640,
			"cost_credits": 0.042,
		},
	}
	close(ch)

	got := collectEvalEvents(ch)
	if len(got.ApprovalIDs) != 1 || got.ApprovalIDs[0] != "apr-eval-001" {
		t.Fatalf("expected approval id apr-eval-001, got %v", got.ApprovalIDs)
	}
	if !strings.Contains(got.Reply, "[AWAITING_APPROVAL:skill:skill_read_file]") {
		t.Fatalf("expected HITL marker in reply, got %q", got.Reply)
	}
	if got.ResolvedModel != "deepseek-v4.1-flash" || got.TotalTokens != 640 {
		t.Fatalf("unexpected model/tokens: %+v", got)
	}

	scored := drivers.ScoreEvalCase(drivers.EvalCase{
		ID:            "hitl-1",
		Name:          "技能执行人工确认拦截",
		MustContain:   []string{"AWAITING_APPROVAL", "人工确认"},
		ExpectedTools: []string{"kb_search", "skill_read_file"},
	}, got.Reply, got.ToolsUsed, got.CitationsCount, 320, got.ErrStr)
	if !scored.Passed || scored.Score != 100 {
		t.Fatalf("expected HITL eval case to pass with score 100, got passed=%v score=%d reasons=%v", scored.Passed, scored.Score, scored.Reasons)
	}
}

func TestCollectEvalEventsStandardReplyAndCitations(t *testing.T) {
	ch := make(chan core.AgentEvent, 3)
	ch <- core.AgentEvent{Type: core.EventToolCall, Content: "kb_search"}
	ch <- core.AgentEvent{
		Type:    core.EventMessage,
		Content: "北京住宿标准上限 550 元/晚。",
		Metadata: map[string]any{
			"model": "deepseek-v4.1-flash",
			"citations": []any{
				map[string]any{"title": "差旅制度.md"},
			},
		},
	}
	ch <- core.AgentEvent{
		Type: core.EventDone,
		Metadata: map[string]any{
			"total_tokens": float64(512),
			"cost_credits": 0.031,
		},
	}
	close(ch)

	got := collectEvalEvents(ch)
	if got.CitationsCount != 1 || got.TotalTokens != 512 || len(got.ApprovalIDs) != 0 {
		t.Fatalf("unexpected standard collection: %+v", got)
	}
}
