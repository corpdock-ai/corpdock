package gov

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/robfig/cron/v3"
)

// AutomationScheduler actually schedules enabled automation_tasks in PostgreSQL using robfig/cron,
// logs every execution into automation_runs, and dispatches WorkBuddy-spec HMAC-SHA256 signed Webhooks.
type AutomationScheduler struct {
	mu    sync.Mutex
	store *db.Store
	agent core.AgentEngine
	c     *cron.Cron
}

func NewAutomationScheduler(store *db.Store, agent core.AgentEngine) *AutomationScheduler {
	return &AutomationScheduler{
		store: store,
		agent: agent,
		c:     cron.New(),
	}
}

func (s *AutomationScheduler) Start(ctx context.Context) {
	if s == nil || s.store == nil || s.agent == nil {
		return
	}
	_ = s.Reload(ctx)
	s.c.Start()
}

func (s *AutomationScheduler) Stop() {
	if s != nil && s.c != nil {
		s.c.Stop()
	}
}

func (s *AutomationScheduler) Reload(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.c != nil {
		s.c.Stop()
	}
	s.c = cron.New()

	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, COALESCE(agent_id,'agent-analyst'), cron_expr, prompt
		FROM automation_tasks WHERE enabled=TRUE
	`)
	if err != nil {
		return err
	}
	defer rows.Close()

	count := 0
	for rows.Next() {
		var id, aid, expr, prompt string
		if rows.Scan(&id, &aid, &expr, &prompt) != nil {
			continue
		}
		taskID, agentID, taskPrompt := id, aid, prompt
		if entryID, err := s.c.AddFunc(expr, func() {
			s.RunTaskBackgroundWithTrigger(taskID, agentID, taskPrompt, "cron")
		}); err != nil {
			log.Printf("[Scheduler] invalid cron %q for task %s: %v", expr, taskID, err)
			continue
		} else {
			entry := s.c.Entry(entryID)
			if !entry.Next.IsZero() {
				_, _ = s.store.Pool.Exec(ctx, `UPDATE automation_tasks SET next_run_at=$2 WHERE id=$1`, taskID, entry.Next)
			}
		}
		count++
	}
	s.c.Start()
	log.Printf("[Scheduler] loaded %d enabled cron automation tasks", count)
	return nil
}

// RunTaskBackground runs a manual trigger in a detached context.
func (s *AutomationScheduler) RunTaskBackground(taskID, agentID, prompt string) string {
	return s.RunTaskBackgroundWithTrigger(taskID, agentID, prompt, "manual")
}

// RunTaskBackgroundWithTrigger runs an automation task, writes automation_runs, and delivers signed Webhooks.
func (s *AutomationScheduler) RunTaskBackgroundWithTrigger(taskID, agentID, prompt, triggerType string) string {
	sid := "sess-auto-" + uuid.NewString()[:6]
	runID := "run-" + uuid.NewString()[:8]
	go func() {
		bgCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		started := time.Now()

		var taskName string
		var targetsRaw json.RawMessage
		_ = s.store.Pool.QueryRow(bgCtx, `SELECT name, COALESCE(webhook_targets,'[]'::jsonb) FROM automation_tasks WHERE id=$1`, taskID).
			Scan(&taskName, &targetsRaw)

		_, _ = s.store.Pool.Exec(bgCtx, `
			INSERT INTO automation_runs (id, automation_id, agent_id, session_id, trigger_type, status)
			VALUES ($1,$2,$3,$4,$5,'running')
		`, runID, taskID, agentID, sid, triggerType)
		_, _ = s.store.Pool.Exec(bgCtx, `UPDATE automation_tasks SET last_run_at=NOW(), last_status='running' WHERE id=$1`, taskID)

		ch, err := s.agent.Run(bgCtx, core.RunRequest{
			SessionID: sid,
			AgentID:   agentID,
			UserID:    "user-admin",
			Channel:   "cron",
			Prompt:    prompt,
		})

		status := "success"
		var finalMsg, errMsg, traceID string
		if err != nil {
			status = "failed"
			errMsg = err.Error()
		} else {
			for ev := range ch {
				switch ev.Type {
				case core.EventMessage:
					finalMsg = ev.Content
				case core.EventError:
					status = "failed"
					errMsg = ev.Content
				case core.EventDone:
					if tid, ok := ev.Metadata["trace_id"].(string); ok {
						traceID = tid
					}
				}
			}
			if bgCtx.Err() == context.DeadlineExceeded {
				status = "timeout"
				errMsg = "automation execution exceeded 3m timeout"
			}
		}

		durMs := time.Since(started).Milliseconds()
		summary := strings.TrimSpace(finalMsg)
		if r := []rune(summary); len(r) > 600 {
			summary = string(r[:600]) + "..."
		}

		// Deliver signed Webhooks per WorkBuddy spec
		var targets []WebhookTarget
		_ = json.Unmarshal(targetsRaw, &targets)
		whStatus := "skipped"
		var whDetail []WebhookDeliveryResult
		if len(targets) > 0 {
			evName := "task_" + status
			whStatus, whDetail = DeliverAutomationWebhooks(context.Background(), targets, WebhookPayload{
				Event:      evName,
				TaskID:     taskID,
				TaskName:   taskName,
				RunID:      runID,
				Status:     status,
				Result:     summary,
				ErrorMsg:   errMsg,
				DurationMs: durMs,
				Timestamp:  time.Now().UnixMilli(),
			}, false)
		}
		whDetailJSON, _ := json.Marshal(whDetail)
		if len(whDetailJSON) == 0 || string(whDetailJSON) == "null" {
			whDetailJSON = []byte("[]")
		}

		_, _ = s.store.Pool.Exec(context.Background(), `
			UPDATE automation_runs
			SET status=$2, duration_ms=$3, trace_id=$4, result_summary=$5, error_msg=$6,
			    webhook_status=$7, webhook_detail=$8::jsonb, finished_at=NOW()
			WHERE id=$1
		`, runID, status, durMs, traceID, summary, errMsg, whStatus, string(whDetailJSON))
		_, _ = s.store.Pool.Exec(context.Background(), `
			UPDATE automation_tasks SET last_run_at=NOW(), last_status=$2 WHERE id=$1
		`, taskID, status)
	}()
	return sid
}
