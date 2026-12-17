package drivers

import (
	"context"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

// SequencedEvent wraps an AgentEvent with a strictly monotonic per-run sequence number
// so reconnecting SSE clients can resume from `?after_seq=N` without missing events.
type SequencedEvent struct {
	Seq   int             `json:"seq"`
	Event core.AgentEvent `json:"event"`
}

type RunStatus struct {
	SessionID     string     `json:"session_id"`
	Running       bool       `json:"running"`
	Seq           int        `json:"seq"`
	Canceled      bool       `json:"canceled"`
	PendingSteers int        `json:"pending_steers,omitempty"`
	StartedAt     time.Time  `json:"started_at"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
}

type runSubscriber struct {
	ch       chan SequencedEvent
	afterSeq int
}

type activeRun struct {
	mu            sync.Mutex
	sessionID     string
	cancel        context.CancelFunc
	startedAt     time.Time
	finishedAt    *time.Time
	done          bool
	canceled      bool
	seq           int
	buffer        []SequencedEvent
	subscribers   map[int]runSubscriber
	nextSubID     int
	pendingSteers []string
}

// RunHub coordinates detached background Agent executions per session, supporting:
// 1. Browser refresh / tab switch resilience (Agent keeps running when HTTP client disconnects)
// 2. Multi-client live SSE reconnect via `after_seq`
// 3. Explicit cancellation (`POST /api/v1/sessions/{id}/cancel`)
type RunHub struct {
	mu   sync.Mutex
	runs map[string]*activeRun
}

func NewRunHub() *RunHub {
	return &RunHub{runs: map[string]*activeRun{}}
}

const (
	maxBufferedEventsPerRun = 4096
	finishedRunRetainTTL    = 5 * time.Minute
)

// Start registers a newly launched background Agent run and begins broadcasting its events.
// If a previous run on the same session is still active, it is canceled first cleanly.
func (h *RunHub) Start(sessionID string, cancel context.CancelFunc, src <-chan core.AgentEvent) {
	h.mu.Lock()
	h.gcLocked()
	if prev, ok := h.runs[sessionID]; ok {
		prev.mu.Lock()
		if !prev.done && prev.cancel != nil {
			prev.canceled = true
			prev.cancel()
		}
		prev.mu.Unlock()
	}
	r := &activeRun{
		sessionID:   sessionID,
		cancel:      cancel,
		startedAt:   time.Now(),
		buffer:      make([]SequencedEvent, 0, 128),
		subscribers: map[int]runSubscriber{},
	}
	h.runs[sessionID] = r
	h.mu.Unlock()

	go func() {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[RunHub] panic recovered in run broadcaster (session=%s): %v", sessionID, rec)
			}
			now := time.Now()
			r.mu.Lock()
			r.done = true
			if r.finishedAt == nil {
				r.finishedAt = &now
			}
			for id, sub := range r.subscribers {
				close(sub.ch)
				delete(r.subscribers, id)
			}
			r.mu.Unlock()
		}()
		for ev := range src {
			r.mu.Lock()
			r.seq++
			se := SequencedEvent{Seq: r.seq, Event: ev}
			if len(r.buffer) >= maxBufferedEventsPerRun {
				// Keep the newest half to stay strictly bounded in memory
				r.buffer = append([]SequencedEvent(nil), r.buffer[maxBufferedEventsPerRun/2:]...)
			}
			r.buffer = append(r.buffer, se)
			for _, sub := range r.subscribers {
				if se.Seq <= sub.afterSeq {
					continue
				}
				select {
				case sub.ch <- se:
				default:
					// Slow subscriber dropped a delta rather than blocking the Agent engine
				}
			}
			r.mu.Unlock()
		}
	}()
}

// Subscribe replays buffered events strictly after `afterSeq` and then streams live events.
func (h *RunHub) Subscribe(sessionID string, afterSeq int) (ch <-chan SequencedEvent, status RunStatus, ok bool, unsub func()) {
	h.mu.Lock()
	r, exists := h.runs[sessionID]
	h.mu.Unlock()
	if !exists {
		return nil, RunStatus{SessionID: sessionID, Running: false}, false, func() {}
	}

	r.mu.Lock()
	var replay []SequencedEvent
	for _, se := range r.buffer {
		if se.Seq > afterSeq {
			replay = append(replay, se)
		}
	}
	st := RunStatus{
		SessionID:     r.sessionID,
		Running:       !r.done,
		Seq:           r.seq,
		Canceled:      r.canceled,
		PendingSteers: len(r.pendingSteers),
		StartedAt:     r.startedAt,
		FinishedAt:    r.finishedAt,
	}
	if r.done {
		r.mu.Unlock()
		out := make(chan SequencedEvent, len(replay))
		for _, se := range replay {
			out <- se
		}
		close(out)
		return out, st, true, func() {}
	}

	subCh := make(chan SequencedEvent, max(256, len(replay)+64))
	for _, se := range replay {
		subCh <- se
	}
	r.nextSubID++
	subID := r.nextSubID
	r.subscribers[subID] = runSubscriber{ch: subCh, afterSeq: afterSeq}
	r.mu.Unlock()

	var once sync.Once
	unsubscribe := func() {
		once.Do(func() {
			r.mu.Lock()
			if sub, present := r.subscribers[subID]; present {
				delete(r.subscribers, subID)
				close(sub.ch)
			}
			r.mu.Unlock()
		})
	}
	return subCh, st, true, unsubscribe
}

// Cancel stops an active background Agent run cleanly.
func (h *RunHub) Cancel(sessionID string) bool {
	h.mu.Lock()
	r, exists := h.runs[sessionID]
	h.mu.Unlock()
	if !exists {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.done {
		return false
	}
	r.canceled = true
	if r.cancel != nil {
		r.cancel()
	}
	return true
}

// PushSteer queues a live mid-run user steering/correction instruction onto an active session.
// Returns (queuedCount, true) when accepted, or (0, false) when no active run exists or content is empty.
func (h *RunHub) PushSteer(sessionID, content string) (int, bool) {
	text := strings.TrimSpace(content)
	if text == "" || h == nil {
		return 0, false
	}
	h.mu.Lock()
	r, exists := h.runs[sessionID]
	h.mu.Unlock()
	if !exists {
		return 0, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.done || r.canceled {
		return 0, false
	}
	if len(r.pendingSteers) >= 12 {
		r.pendingSteers = append(r.pendingSteers[1:], text)
	} else {
		r.pendingSteers = append(r.pendingSteers, text)
	}
	return len(r.pendingSteers), true
}

// DrainSteers atomically dequeues all pending mid-run steering instructions for the session.
func (h *RunHub) DrainSteers(sessionID string) []string {
	if h == nil {
		return nil
	}
	h.mu.Lock()
	r, exists := h.runs[sessionID]
	h.mu.Unlock()
	if !exists {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.pendingSteers) == 0 {
		return nil
	}
	out := make([]string, len(r.pendingSteers))
	copy(out, r.pendingSteers)
	r.pendingSteers = nil
	return out
}

// Status inspects whether a session currently has an active background run.
func (h *RunHub) Status(sessionID string) RunStatus {
	h.mu.Lock()
	r, exists := h.runs[sessionID]
	h.mu.Unlock()
	if !exists {
		return RunStatus{SessionID: sessionID, Running: false}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return RunStatus{
		SessionID:     r.sessionID,
		Running:       !r.done,
		Seq:           r.seq,
		Canceled:      r.canceled,
		PendingSteers: len(r.pendingSteers),
		StartedAt:     r.startedAt,
		FinishedAt:    r.finishedAt,
	}
}

// ActiveCount returns how many sessions are currently running in the background.
func (h *RunHub) ActiveCount() int {
	if h == nil {
		return 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	cnt := 0
	for _, r := range h.runs {
		r.mu.Lock()
		if !r.done {
			cnt++
		}
		r.mu.Unlock()
	}
	return cnt
}

func (h *RunHub) gcLocked() {
	cutoff := time.Now().Add(-finishedRunRetainTTL)
	for sid, r := range h.runs {
		r.mu.Lock()
		expired := r.done && r.finishedAt != nil && r.finishedAt.Before(cutoff)
		r.mu.Unlock()
		if expired {
			delete(h.runs, sid)
		}
	}
}
