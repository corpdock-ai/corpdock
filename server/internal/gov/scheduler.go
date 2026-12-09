package gov

import (
	"context"
	"log"
	"sync"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/robfig/cron/v3"
)

// AutomationScheduler actually schedules enabled automation_tasks in PostgreSQL using robfig/cron.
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
		if _, err := s.c.AddFunc(expr, func() {
			s.RunTaskBackground(taskID, agentID, taskPrompt)
		}); err != nil {
			log.Printf("[Scheduler] invalid cron %q for task %s: %v", expr, taskID, err)
			continue
		}
		count++
	}
	s.c.Start()
	log.Printf("[Scheduler] loaded %d enabled cron automation tasks", count)
	return nil
}

// RunTaskBackground runs an automation task in a detached context (never killed by HTTP request cancellation).
func (s *AutomationScheduler) RunTaskBackground(taskID, agentID, prompt string) string {
	sid := "sess-auto-" + uuid.NewString()[:6]
	go func() {
		bgCtx := context.Background()
		_, _ = s.store.Pool.Exec(bgCtx, `UPDATE automation_tasks SET last_run_at=NOW(), last_status='running' WHERE id=$1`, taskID)
		ch, err := s.agent.Run(bgCtx, core.RunRequest{
			SessionID: sid,
			AgentID:   agentID,
			UserID:    "user-admin",
			Channel:   "cron",
			Prompt:    prompt,
		})
		if err != nil {
			_, _ = s.store.Pool.Exec(bgCtx, `UPDATE automation_tasks SET last_status='error' WHERE id=$1`, taskID)
			return
		}
		status := "success"
		for ev := range ch {
			if ev.Type == core.EventError {
				status = "error"
			}
		}
		_, _ = s.store.Pool.Exec(bgCtx, `UPDATE automation_tasks SET last_run_at=NOW(), last_status=$2 WHERE id=$1`, taskID, status)
	}()
	return sid
}
