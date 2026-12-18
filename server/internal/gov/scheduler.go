package gov

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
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
	vault *crypto.Vault
	c     *cron.Cron
}

func NewAutomationScheduler(store *db.Store, agent core.AgentEngine) *AutomationScheduler {
	return &AutomationScheduler{
		store: store,
		agent: agent,
		c:     cron.New(),
	}
}

// WithVault enables decrypting channel_configs outbound IM webhooks when pushing automation results.
func (s *AutomationScheduler) WithVault(v *crypto.Vault) *AutomationScheduler {
	s.vault = v
	return s
}

func (s *AutomationScheduler) Start(ctx context.Context) {
	if s == nil || s.store == nil || s.agent == nil {
		return
	}
	_ = s.Reload(ctx)
}

func (s *AutomationScheduler) Stop() {
	if s == nil {
		return
	}
	s.mu.Lock()
	c := s.c
	s.c = nil
	s.mu.Unlock()
	if c != nil {
		c.Stop()
	}
}

func (s *AutomationScheduler) Reload(ctx context.Context) error {
	if s == nil {
		return nil
	}
	if s.store == nil || s.store.Pool == nil {
		s.mu.Lock()
		if s.c != nil {
			s.c.Stop()
		}
		s.c = cron.New()
		s.c.Start()
		s.mu.Unlock()
		return nil
	}

	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, COALESCE(agent_id,'agent-analyst'), cron_expr, prompt
		FROM automation_tasks WHERE enabled=TRUE
	`)
	if err != nil {
		return err
	}
	defer rows.Close()

	type taskSpec struct {
		id, agentID, expr, prompt string
	}
	var specs []taskSpec
	for rows.Next() {
		var sp taskSpec
		if rows.Scan(&sp.id, &sp.agentID, &sp.expr, &sp.prompt) == nil {
			specs = append(specs, sp)
		}
	}

	nextCron := cron.New()
	type scheduledEntry struct {
		taskID  string
		entryID cron.EntryID
	}
	var added []scheduledEntry
	for _, sp := range specs {
		taskID, agentID, taskPrompt := sp.id, sp.agentID, sp.prompt
		entryID, addErr := nextCron.AddFunc(sp.expr, func() {
			s.RunTaskBackgroundWithTrigger(taskID, agentID, taskPrompt, "cron")
		})
		if addErr != nil {
			log.Printf("[Scheduler] invalid cron %q for task %s: %v", sp.expr, taskID, addErr)
			continue
		}
		added = append(added, scheduledEntry{taskID: taskID, entryID: entryID})
	}

	// Start the cron instance BEFORE reading entry.Next so robfig/cron computes valid next-run timestamps,
	// and swap s.c under s.mu to eliminate all data races with Start/Stop/Reload.
	nextCron.Start()
	type nextUpdate struct {
		taskID  string
		nextRun time.Time
	}
	updates := make([]nextUpdate, 0, len(added))
	for _, item := range added {
		entry := nextCron.Entry(item.entryID)
		if !entry.Next.IsZero() {
			updates = append(updates, nextUpdate{taskID: item.taskID, nextRun: entry.Next})
		}
	}

	s.mu.Lock()
	oldCron := s.c
	s.c = nextCron
	s.mu.Unlock()
	if oldCron != nil {
		oldCron.Stop()
	}

	for _, u := range updates {
		_, _ = s.store.Pool.Exec(ctx, `UPDATE automation_tasks SET next_run_at=$2 WHERE id=$1`, u.taskID, u.nextRun)
	}
	log.Printf("[Scheduler] loaded %d enabled cron automation tasks", len(added))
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
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[automation:%s] recovered panic (run=%s): %v", taskID, runID, rec)
				errCtx, errCancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer errCancel()
				_, _ = s.store.Pool.Exec(errCtx, `UPDATE automation_runs SET status='failed', error_text=$2, finished_at=NOW() WHERE id=$1`, runID, fmt.Sprintf("panic: %v", rec))
				_, _ = s.store.Pool.Exec(errCtx, `UPDATE automation_tasks SET last_status='failed' WHERE id=$1`, taskID)
			}
		}()
		bgCtx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		started := time.Now()

		var taskName string
		var targetsRaw, pushChRaw json.RawMessage
		_ = s.store.Pool.QueryRow(bgCtx, `SELECT name, COALESCE(webhook_targets,'[]'::jsonb), COALESCE(push_channels,'["web"]'::jsonb) FROM automation_tasks WHERE id=$1`, taskID).
			Scan(&taskName, &targetsRaw, &pushChRaw)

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
			status, finalMsg, errMsg, traceID = collectAutomationRunEvents(ch, bgCtx)
		}

		durMs := time.Since(started).Milliseconds()
		summary := strings.TrimSpace(finalMsg)
		if r := []rune(summary); len(r) > 600 {
			summary = string(r[:600]) + "..."
		}

		// Deliver signed Webhooks per WorkBuddy spec + Tri-IM Outbound Bot cards (v0.1.18)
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

		// Deliver to selected Tri-IM push_channels (feishu / dingtalk / wecom) when outbound bot webhook is configured
		var pushChs []string
		_ = json.Unmarshal(pushChRaw, &pushChs)
		imOK, imFail := 0, 0
		for _, ch := range pushChs {
			plat := strings.ToLower(strings.TrimSpace(ch))
			if plat != "feishu" && plat != "dingtalk" && plat != "wecom" {
				continue
			}
			var encURL, encSign string
			if s.store.Pool.QueryRow(context.Background(), `
				SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
				FROM channel_configs WHERE platform=$1
			`, plat).Scan(&encURL, &encSign) != nil || strings.TrimSpace(encURL) == "" {
				continue
			}
			decURL := encURL
			decSign := encSign
			if s.vault != nil {
				if d, err := s.vault.Decrypt(encURL); err == nil {
					decURL = d
				}
				if encSign != "" {
					if d, err := s.vault.Decrypt(encSign); err == nil {
						decSign = d
					}
				}
			}
			bodyMd := summary
			if bodyMd == "" && errMsg != "" {
				bodyMd = "执行异常：" + errMsg
			}
			if bodyMd == "" {
				bodyMd = "任务已完成，无正文输出。"
			}
			imRes := DeliverIMWebhook(context.Background(), plat, decURL, decSign, IMOutboundMessage{
				Title:        fmt.Sprintf("企坞定时任务 · %s (%s)", taskName, status),
				MarkdownBody: bodyMd,
				Status:       status,
				Source:       "automation",
				MetaLines:    []string{fmt.Sprintf("触发方式: %s", triggerType), fmt.Sprintf("耗时: %.1fs", float64(durMs)/1000.0), fmt.Sprintf("Run: %s", runID)},
			}, false)
			whDetail = append(whDetail, WebhookDeliveryResult{
				URL:        fmt.Sprintf("im://%s (%s)", plat, MaskWebhookURL(decURL)),
				Status:     imRes.Status,
				HTTPStatus: imRes.HTTPStatus,
				Error:      imRes.Message,
			})
			if imRes.OK {
				imOK++
			} else if imRes.Status == "failed" {
				imFail++
			}
		}
		if imOK > 0 || imFail > 0 {
			switch {
			case whStatus == "skipped" && imFail == 0:
				whStatus = "success"
			case whStatus == "skipped" && imOK == 0:
				whStatus = "failed"
			case imFail > 0 && (whStatus == "success" || imOK > 0):
				whStatus = "partial"
			case imOK > 0 && whStatus == "failed":
				whStatus = "partial"
			}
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

// collectAutomationRunEvents aggregates an AgentEvent stream from a scheduled automation task
// into terminal run status (success / awaiting_approval / failed / timeout), summary, error, and trace_id.
func collectAutomationRunEvents(ch <-chan core.AgentEvent, runCtx context.Context) (status, finalMsg, errMsg, traceID string) {
	status = "success"
	for ev := range ch {
		switch ev.Type {
		case core.EventMessage:
			finalMsg = ev.Content
		case core.EventApprovalRequired:
			status = "awaiting_approval"
			aid, _ := ev.Metadata["approval_id"].(string)
			if aid != "" {
				finalMsg = fmt.Sprintf("定时任务触发了人工确认门控（审批单 %s）：%s — 请管理员在「待审批队列」或三端群审批卡片中批准后继续。", aid, ev.Content)
			} else {
				finalMsg = fmt.Sprintf("定时任务触发了人工确认门控：%s — 请管理员在「待审批队列」中处理。", ev.Content)
			}
		case core.EventError:
			status = "failed"
			errMsg = ev.Content
		case core.EventDone:
			if tid, ok := ev.Metadata["trace_id"].(string); ok {
				traceID = tid
			}
		}
	}
	if runCtx != nil && runCtx.Err() == context.DeadlineExceeded {
		status = "timeout"
		errMsg = "automation execution exceeded 3m timeout"
	}
	return status, finalMsg, errMsg, traceID
}
