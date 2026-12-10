package drivers

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
)

// TestRunHubHighConcurrencyStress verifies zero data races, panics, or dropped terminal events
// across 24 concurrent background sessions x 6 concurrent SSE subscribers x 80 events each.
func TestRunHubHighConcurrencyStress(t *testing.T) {
	hub := NewRunHub()
	const numSessions = 24
	const subsPerSession = 6
	const eventsPerSession = 80

	var wg sync.WaitGroup
	for s := 0; s < numSessions; s++ {
		sid := fmt.Sprintf("stress-sess-%02d", s)
		src := make(chan core.AgentEvent, 16)
		ctx, cancel := context.WithCancel(context.Background())
		hub.Start(sid, cancel, src)

		// Producer goroutine
		wg.Add(1)
		go func(sessionID string, sessionIdx int, ch chan core.AgentEvent, c context.Context) {
			defer wg.Done()
			defer close(ch)
			for i := 1; i <= eventsPerSession; i++ {
				select {
				case <-c.Done():
					return
				default:
				}
				ch <- core.AgentEvent{
					Type:    core.EventMessageDelta,
					Content: fmt.Sprintf("chunk-%d-%d ", sessionIdx, i),
				}
				if sessionIdx%5 == 0 && i == 35 {
					// Simulate mid-flight cancellation on 20% of sessions
					hub.Cancel(sessionID)
					return
				}
			}
			ch <- core.AgentEvent{Type: core.EventDone}
		}(sid, s, src, ctx)

		// Multiple concurrent subscribers joining at staggered offsets (0, 5, 10...)
		for sub := 0; sub < subsPerSession; sub++ {
			wg.Add(1)
			afterSeq := sub * 5
			go func(sessionID string, after int) {
				defer wg.Done()
				ch, _, ok, unsub := hub.Subscribe(sessionID, after)
				if !ok {
					return
				}
				defer unsub()
				prevSeq := after
				for ev := range ch {
					if ev.Seq <= prevSeq {
						t.Errorf("non-monotonic seq: prev=%d got=%d", prevSeq, ev.Seq)
						return
					}
					prevSeq = ev.Seq
				}
			}(sid, afterSeq)
		}
	}

	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatalf("RunHub high-concurrency stress timed out (potential deadlock)")
	}

	// Wait briefly for hub broadcast goroutines to mark runs finished
	deadline := time.Now().Add(2 * time.Second)
	for hub.ActiveCount() > 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if active := hub.ActiveCount(); active != 0 {
		t.Fatalf("expected 0 active runs after completion, got %d", active)
	}
}

// TestParallelGroundingCompactionAndIMStress hammers stateless & bounded utilities across 16 goroutines under -race.
func TestParallelGroundingCompactionAndIMStress(t *testing.T) {
	big := strings.Repeat("企业财报明细字段测试文本。", 120)
	var wg sync.WaitGroup
	for g := 0; g < 16; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				_ = FormatGroundingGuidance([]string{"kb_search", "web_search", "sandbox_bash"})
				msgs := []*schema.Message{
					schema.SystemMessage("sys"),
					schema.UserMessage("q1"),
					schema.ToolMessage(big, "c1", schema.WithToolName("kb_search")),
					schema.UserMessage("q2"),
					schema.AssistantMessage("a2", nil),
					schema.UserMessage("q3"),
				}
				_, _ = CompactInLoopMessages(msgs, 500)
				out, _ := SanitizeCitationMarkers("依据[1]和[99]与[2](https://a.b)", 3)
				if strings.Contains(out, "[99]") {
					t.Errorf("failed to sanitize [99] in goroutine %d", id)
				}
				if _, err := ParsePlatformWebhook("feishu", []byte(`{"type":"url_verification","challenge":"c1"}`)); err != nil {
					t.Errorf("webhook parse err: %v", err)
				}
			}
		}(g)
	}
	wg.Wait()
}
