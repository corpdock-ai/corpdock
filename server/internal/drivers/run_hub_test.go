package drivers

import (
	"context"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestRunHubReconnectAndCancel(t *testing.T) {
	hub := NewRunHub()
	ctx, cancel := context.WithCancel(context.Background())
	src := make(chan core.AgentEvent, 8)

	hub.Start("sess-hub-1", cancel, src)
	src <- core.AgentEvent{Type: core.EventThinking, Content: "step1"}
	src <- core.AgentEvent{Type: core.EventMessageDelta, Content: "hello "}

	// Give broadcaster goroutine a moment to buffer
	time.Sleep(25 * time.Millisecond)

	// Late subscriber reconnects after seq=1 -> must receive seq=2 + live seq=3
	ch, st, ok, unsub := hub.Subscribe("sess-hub-1", 1)
	if !ok || !st.Running {
		t.Fatalf("expected active run, got ok=%v st=%+v", ok, st)
	}
	defer unsub()

	src <- core.AgentEvent{Type: core.EventMessage, Content: "hello world"}
	close(src)

	var got []SequencedEvent
	for se := range ch {
		got = append(got, se)
	}
	if len(got) != 2 || got[0].Seq != 2 || got[1].Seq != 3 || got[1].Event.Content != "hello world" {
		t.Fatalf("unexpected replayed/live events: %+v", got)
	}
	if hub.Status("sess-hub-1").Running {
		t.Fatal("expected run finished")
	}

	// Verify Cancel propagates to background context
	ctx2, cancel2 := context.WithCancel(context.Background())
	src2 := make(chan core.AgentEvent)
	hub.Start("sess-hub-2", cancel2, src2)
	if !hub.Cancel("sess-hub-2") {
		t.Fatal("expected cancel to return true")
	}
	select {
	case <-ctx2.Done():
	case <-time.After(time.Second):
		t.Fatal("expected context canceled")
	}
	close(src2)
	_ = ctx
}
