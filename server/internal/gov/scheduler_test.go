package gov

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestAutomationEventsRequireCompletedOutput(t *testing.T) {
	stream := func(events ...core.AgentEvent) <-chan core.AgentEvent {
		ch := make(chan core.AgentEvent, len(events))
		for _, event := range events {
			ch <- event
		}
		close(ch)
		return ch
	}
	for _, ch := range []<-chan core.AgentEvent{
		nil, stream(), stream(core.AgentEvent{Type: core.EventMessage, Content: "unfinished"}),
		stream(core.AgentEvent{Type: core.EventDone}),
		stream(core.AgentEvent{Type: core.EventMessage, Content: "Canceled", Metadata: map[string]any{"canceled": true}}, core.AgentEvent{Type: core.EventDone}),
		stream(core.AgentEvent{Type: core.EventMessage, Content: " "}, core.AgentEvent{Type: core.EventDone}),
	} {
		status, _, reason, _ := collectAutomationRunEvents(ch, t.Context())
		if status != "failed" || reason == "" {
			t.Fatalf("incomplete run: %s %s", status, reason)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if status, _, _, _ := collectAutomationRunEvents(make(chan core.AgentEvent), ctx); status != "timeout" {
		t.Fatalf("stalled stream: %s", status)
	}
}

func TestCollectAutomationRunEvents_AwaitingApproval(t *testing.T) {
	ch := make(chan core.AgentEvent, 3)
	ch <- core.AgentEvent{
		Type:     core.EventApprovalRequired,
		Content:  "执行写入操作需人工确认",
		Metadata: map[string]any{"approval_id": "appr-cron-101", "tool_name": "erp_update_price"},
	}
	ch <- core.AgentEvent{
		Type:     core.EventDone,
		Metadata: map[string]any{"trace_id": "trc-cron-101"},
	}
	close(ch)

	status, msg, errMsg, traceID := collectAutomationRunEvents(ch, context.Background())
	if status != "awaiting_approval" {
		t.Fatalf("expected status=awaiting_approval, got %q", status)
	}
	if !strings.Contains(msg, "appr-cron-101") || !strings.Contains(msg, "人工确认门控") {
		t.Fatalf("expected actionable approval notice with ID, got %q", msg)
	}
	if errMsg != "" {
		t.Fatalf("expected empty errMsg on approval pause, got %q", errMsg)
	}
	if traceID != "trc-cron-101" {
		t.Fatalf("expected traceID=trc-cron-101, got %q", traceID)
	}
}

func TestCollectAutomationRunEvents_SuccessErrorTimeout(t *testing.T) {
	// 1. Success path
	chOK := make(chan core.AgentEvent, 2)
	chOK <- core.AgentEvent{Type: core.EventMessage, Content: "日报已汇总完毕"}
	chOK <- core.AgentEvent{Type: core.EventDone, Metadata: map[string]any{"trace_id": "trc-ok"}}
	close(chOK)
	status, msg, errMsg, tid := collectAutomationRunEvents(chOK, context.Background())
	if status != "success" || msg != "日报已汇总完毕" || errMsg != "" || tid != "trc-ok" {
		t.Fatalf("unexpected success outcome: status=%q msg=%q err=%q tid=%q", status, msg, errMsg, tid)
	}

	// 2. Error path
	chErr := make(chan core.AgentEvent, 1)
	chErr <- core.AgentEvent{Type: core.EventError, Content: "upstream model 503"}
	close(chErr)
	status, _, errMsg, _ = collectAutomationRunEvents(chErr, context.Background())
	if status != "failed" || errMsg != "upstream model 503" {
		t.Fatalf("unexpected error outcome: status=%q err=%q", status, errMsg)
	}

	// 3. Timeout path
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	chTO := make(chan core.AgentEvent)
	close(chTO)
	status, _, errMsg, _ = collectAutomationRunEvents(chTO, ctx)
	if status != "timeout" || !strings.Contains(errMsg, "timeout") {
		t.Fatalf("unexpected timeout outcome: status=%q err=%q", status, errMsg)
	}
}
