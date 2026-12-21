package gov

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/robfig/cron/v3"
)

const AutomationTimezone = "Asia/Shanghai"

var automationLocation = func() *time.Location {
	location, err := time.LoadLocation(AutomationTimezone)
	if err != nil {
		panic(err)
	}
	return location
}()

var (
	ErrAutomationRunning     = errors.New("任务正在运行，请等待本次执行结束")
	ErrAutomationUnavailable = errors.New("任务创建人已停用、权限已变更或助手不可用")
	ErrSchedulerUnavailable  = errors.New("调度器暂不可用")
)

// NextAutomationRuns is shared by validation, previews and the dispatcher.
func NextAutomationRuns(expr string, after time.Time, count int) ([]time.Time, error) {
	expr = strings.TrimSpace(expr)
	if len(strings.Fields(expr)) != 5 || strings.Contains(expr, "=") || strings.HasPrefix(expr, "@") {
		return nil, errors.New("请填写 5 段标准 Cron 表达式（分 时 日 月 周）")
	}
	spec, err := cron.ParseStandard(expr)
	if err != nil {
		return nil, errors.New("Cron 表达式无效，请检查取值范围（星期为 0–6）")
	}
	times := make([]time.Time, 0, count)
	next := after.In(automationLocation)
	for range count {
		next = spec.Next(next)
		if next.IsZero() {
			return nil, errors.New("该 Cron 表达式在未来五年内没有执行时间")
		}
		times = append(times, next)
	}
	return times, nil
}

type AutomationScheduler struct {
	mu    sync.Mutex
	store *db.Store
	agent core.AgentEngine
	vault *crypto.Vault
	c     *cron.Cron
}

func NewAutomationScheduler(store *db.Store, agent core.AgentEngine) *AutomationScheduler {
	return &AutomationScheduler{store: store, agent: agent}
}

func (s *AutomationScheduler) WithVault(v *crypto.Vault) *AutomationScheduler { s.vault = v; return s }

func (s *AutomationScheduler) Start(ctx context.Context) {
	if s == nil || s.store == nil || s.store.Pool == nil || s.agent == nil {
		return
	}
	if err := s.Reload(ctx); err != nil {
		log.Printf("[scheduler] initial schedule refresh failed (%T)", err)
	}
}

func (s *AutomationScheduler) Stop() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.c != nil {
		s.c.Stop()
		s.c = nil
	}
}

// A single minute tick reads due tasks from PostgreSQL. Edits update the next
// instant in the same statement, so there is no stale callback to unregister.
func (s *AutomationScheduler) Reload(ctx context.Context) error {
	if s == nil || s.store == nil || s.store.Pool == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.c == nil {
		s.c = cron.New(cron.WithLocation(automationLocation), cron.WithChain(cron.SkipIfStillRunning(cron.DefaultLogger)))
		_, err := s.c.AddFunc("* * * * *", func() {
			tick, cancel := context.WithTimeout(context.Background(), 50*time.Second)
			defer cancel()
			if err := s.dispatchDue(tick); err != nil {
				log.Printf("[scheduler] dispatch failed (%T)", err)
			}
		})
		if err != nil {
			return err
		}
		s.c.Start()
	}
	if err := s.expireStaleRuns(ctx); err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.store.Pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `UPDATE automation_tasks SET next_run_at=NULL WHERE NOT enabled AND next_run_at IS NOT NULL`)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT id,cron_expr,next_run_at FROM automation_tasks WHERE enabled ORDER BY id FOR UPDATE`)
		if err != nil {
			return err
		}
		type spec struct {
			ID, Expr string
			Next     *time.Time
		}
		specs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[spec])
		if err != nil {
			return err
		}
		batch := &pgx.Batch{}
		now := time.Now()
		for _, task := range specs {
			// A second replica starting in the scheduled minute must not
			// advance a due slot before the first replica has claimed it.
			after := now
			if task.Next != nil && task.Next.Equal(now.Truncate(time.Minute)) {
				after = task.Next.Add(-time.Nanosecond)
			}
			next, err := NextAutomationRuns(task.Expr, after, 1)
			if err != nil {
				batch.Queue(`UPDATE automation_tasks SET next_run_at=NULL,schedule_error=$2 WHERE id=$1`, task.ID, err.Error())
			} else {
				batch.Queue(`UPDATE automation_tasks SET next_run_at=$2,schedule_error='' WHERE id=$1`, task.ID, next[0])
			}
		}
		if batch.Len() == 0 {
			return nil
		}
		return tx.SendBatch(ctx, batch).Close()
	})
}

func (s *AutomationScheduler) expireStaleRuns(ctx context.Context) error {
	// The Agent deadline is three minutes and outbound delivery has its own
	// 30-second budget. Do not reset another running instance's recent work.
	_, err := s.store.Pool.Exec(ctx, `
		WITH expired AS (
			UPDATE automation_runs SET status='timeout',finished_at=NOW(),error_msg='任务中断，已超过最长执行时间'
			WHERE status='running' AND created_at<NOW()-INTERVAL '5 minutes'
		)
		UPDATE automation_tasks t SET last_status='timeout' WHERE last_status='running'
		 AND COALESCE(last_run_at,created_at)<NOW()-INTERVAL '5 minutes'
		 AND NOT EXISTS(SELECT 1 FROM automation_runs r WHERE r.automation_id=t.id
		   AND r.status='running' AND r.created_at>=NOW()-INTERVAL '5 minutes')`)
	return err
}

func (s *AutomationScheduler) dispatchDue(ctx context.Context) error {
	if err := s.expireStaleRuns(ctx); err != nil {
		return err
	}
	rows, err := s.store.Pool.Query(ctx, `SELECT id,next_run_at FROM automation_tasks WHERE enabled AND next_run_at<=NOW() ORDER BY next_run_at,id`)
	if err != nil {
		return err
	}
	type due struct {
		ID string
		At time.Time
	}
	tasks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[due])
	if err != nil {
		return err
	}
	for _, task := range tasks {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if _, err := s.claim(ctx, task.ID, &task.At); err != nil && !errors.Is(err, ErrAutomationRunning) && !errors.Is(err, pgx.ErrNoRows) {
			log.Printf("[scheduler] task %s could not be started (%T)", task.ID, err)
		}
	}
	return nil
}

type AutomationRun struct {
	AutomationID string `json:"automation_id"`
	RunID        string `json:"run_id"`
	SessionID    string `json:"session_id"`
	Status       string `json:"status"`
}

type scheduledRun struct {
	AutomationRun
	agentID, prompt, name, trigger, creator, department string
	targets, pushChannels                               json.RawMessage
}

// RunManual executes the saved prompt, including when the schedule is paused.
// It never sends the task's configured Webhook or group notifications.
func (s *AutomationScheduler) RunManual(ctx context.Context, taskID string) (AutomationRun, error) {
	return s.claim(ctx, taskID, nil)
}

// Adapt the shared Agent visibility predicate to the task creator in this
// row. UNION terminates even when an imported department hierarchy has a cycle.
var automationAgentAccessSQL = strings.NewReplacer(
	"$1", "u.role", "$2", "u.department_id", "$3", `ARRAY(
		WITH RECURSIVE lineage(id) AS (
			SELECT u.department_id UNION
			SELECT d.parent_id FROM departments d JOIN lineage l ON d.id=l.id
		)
		SELECT id FROM lineage WHERE id IS NOT NULL UNION SELECT 'dept-root'
	)`,
).Replace(db.AgentInvokeSQL)

func (s *AutomationScheduler) claim(ctx context.Context, taskID string, slot *time.Time) (AutomationRun, error) {
	if s == nil || s.store == nil || s.store.Pool == nil || s.agent == nil {
		return AutomationRun{}, ErrSchedulerUnavailable
	}
	run := scheduledRun{AutomationRun: AutomationRun{
		AutomationID: taskID, RunID: "run-" + uuid.NewString(), SessionID: "sess-auto-" + uuid.NewString(), Status: "running",
	}, trigger: "manual"}
	var rejected error
	err := pgx.BeginFunc(ctx, s.store.Pool, func(tx pgx.Tx) error {
		var enabled, valid bool
		var expr string
		var next *time.Time
		// Keep the task locked until the run record and its next scheduled
		// instant are committed. Validate the original user's current role,
		// department and Agent visibility, even for a company-admin request.
		err := tx.QueryRow(ctx, `
			SELECT t.name,t.prompt,COALESCE(t.agent_id,''),t.enabled,t.cron_expr,t.next_run_at,
			       t.creator_user_id,COALESCE(u.department_id,''),t.webhook_targets,t.push_channels,
			       COALESCE(`+automationAgentAccessSQL+` AND u.status='active' AND (
			           (t.owner_dept_id='' AND u.role='super_admin') OR
			           (t.owner_dept_id<>'' AND u.role='dept_admin' AND u.department_id=t.owner_dept_id)
			       ),false)
			FROM automation_tasks t LEFT JOIN users u ON u.id=t.creator_user_id
			LEFT JOIN agents a ON a.id=t.agent_id WHERE t.id=$1 FOR UPDATE OF t
		`, taskID).Scan(&run.name, &run.prompt, &run.agentID, &enabled, &expr, &next, &run.creator, &run.department, &run.targets, &run.pushChannels, &valid)
		if err != nil {
			return err
		}
		if slot != nil {
			if !enabled || next == nil || !next.Equal(*slot) || slot.After(time.Now()) {
				return pgx.ErrNoRows
			}
			run.trigger = "cron"
			times, err := NextAutomationRuns(expr, time.Now(), 1)
			if err != nil {
				rejected = err
				_, err = tx.Exec(ctx, `UPDATE automation_tasks SET next_run_at=NULL,schedule_error=$2 WHERE id=$1`, taskID, rejected.Error())
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE automation_tasks SET next_run_at=$2,schedule_error='' WHERE id=$1`, taskID, times[0]); err != nil {
				return err
			}
		}
		var running bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM automation_runs WHERE automation_id=$1 AND status='running')`, taskID).Scan(&running); err != nil {
			return err
		}
		if running {
			rejected = ErrAutomationRunning
			return nil
		}
		var reason string
		if !valid || strings.TrimSpace(run.prompt) == "" {
			run.Status = "failed"
			run.SessionID = ""
			rejected = ErrAutomationUnavailable
			reason = rejected.Error()
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO automation_runs(id,automation_id,agent_id,session_id,trigger_type,status,error_msg,finished_at)
			VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $6='failed' THEN NOW() END)
		`, run.RunID, taskID, run.agentID, run.SessionID, run.trigger, run.Status, reason); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE automation_tasks SET last_status=$2,last_run_at=NOW() WHERE id=$1`, taskID, run.Status)
		return err
	})
	if err != nil {
		return AutomationRun{}, err
	}
	if rejected != nil {
		return run.AutomationRun, rejected
	}
	go s.execute(run)
	return run.AutomationRun, nil
}

func (s *AutomationScheduler) execute(run scheduledRun) {
	started := time.Now()
	status, summary, reason, trace := "failed", "", "", ""
	delivery := "skipped"
	details := []WebhookDeliveryResult{}
	defer func() {
		if rec := recover(); rec != nil {
			status, reason = "failed", "定时任务执行异常"
			log.Printf("[scheduler] recovered run %s (%T)", run.RunID, rec)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := pgx.BeginFunc(ctx, s.store.Pool, func(tx pgx.Tx) error {
			tag, err := tx.Exec(ctx, `
				UPDATE automation_runs SET status=$2,duration_ms=$3,trace_id=$4,result_summary=$5,error_msg=$6,
				    webhook_status=$7,webhook_detail=$8::jsonb,finished_at=NOW() WHERE id=$1 AND status='running'
			`, run.RunID, status, time.Since(started).Milliseconds(), trace, summary, reason, delivery, details)
			if err != nil || tag.RowsAffected() != 1 {
				return err
			}
			_, err = tx.Exec(ctx, `UPDATE automation_tasks SET last_status=$2 WHERE id=$1`, run.AutomationID, status)
			return err
		})
		if err != nil {
			log.Printf("[scheduler] result persistence failed for %s (%T)", run.RunID, err)
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	ch, err := s.agent.Run(ctx, core.RunRequest{SessionID: run.SessionID, AgentID: run.agentID, UserID: run.creator, DepartmentID: run.department, Channel: "cron", Prompt: run.prompt})
	if err != nil {
		reason = "助手启动失败"
	} else {
		status, summary, reason, trace = collectAutomationRunEvents(ch, ctx)
	}
	cancel()
	summary = strings.TrimSpace(summary)
	if runes := []rune(summary); len(runes) > 600 {
		summary = string(runes[:600]) + "..."
	}
	if run.trigger == "manual" {
		return
	}
	delivery, details = s.notify(run, status, summary, reason, time.Since(started))
}

func (s *AutomationScheduler) notify(run scheduledRun, status, summary, reason string, duration time.Duration) (string, []WebhookDeliveryResult) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	details := []WebhookDeliveryResult{}
	targets, err := DecodeAutomationTargets(s.vault, run.targets)
	if err != nil {
		details = append(details, WebhookDeliveryResult{Status: "failed", Error: "读取 Webhook 配置失败"})
	} else if len(targets) > 0 {
		_, results := DeliverAutomationWebhooks(ctx, targets, WebhookPayload{
			Event: "task_" + status, TaskID: run.AutomationID, TaskName: run.name, RunID: run.RunID,
			Status: status, Result: summary, ErrorMsg: reason, DurationMs: duration.Milliseconds(), Timestamp: time.Now().UnixMilli(),
		}, false)
		details = append(details, results...)
	}

	var channels []string
	if err := json.Unmarshal(run.pushChannels, &channels); err != nil {
		details = append(details, WebhookDeliveryResult{Status: "failed", Error: "读取通知渠道失败"})
	}
	for _, platform := range channels {
		if platform != "feishu" && platform != "dingtalk" && platform != "wecom" {
			continue
		}
		detail := WebhookDeliveryResult{URL: "im://" + platform, Status: "failed", Error: "群机器人未启用或配置不可用"}
		var rawURL, rawKey string
		err := s.store.Pool.QueryRow(ctx, `
			SELECT COALESCE(outbound_webhook_enc,''),COALESCE(outbound_sign_enc,'')
			FROM channel_configs WHERE platform=$1 AND enabled
		`, platform).Scan(&rawURL, &rawKey)
		if err == nil && s.vault != nil && rawURL != "" {
			url, urlErr := s.vault.Decrypt(rawURL)
			key, keyErr := s.vault.Decrypt(rawKey)
			if urlErr == nil && keyErr == nil {
				body := summary
				if body == "" {
					body = reason
				}
				res := DeliverIMWebhook(ctx, platform, url, key, IMOutboundMessage{
					Title: fmt.Sprintf("企坞定时任务 · %s (%s)", run.name, status), MarkdownBody: body,
					Status: status, Source: "automation", MetaLines: []string{"Run: " + run.RunID},
				}, false)
				detail.HTTPStatus = res.HTTPStatus
				if res.OK {
					detail.Status = "success"
					detail.Error = ""
				} else {
					detail.Error = "群机器人通知未送达"
				}
			}
		}
		details = append(details, detail)
	}
	var sent, failed bool
	for _, result := range details {
		sent = sent || result.Status == "success"
		failed = failed || result.Status == "failed"
	}
	switch {
	case sent && failed:
		return "partial", details
	case failed:
		return "failed", details
	case sent:
		return "success", details
	default:
		return "skipped", details
	}
}

func collectAutomationRunEvents(ch <-chan core.AgentEvent, ctx context.Context) (status, finalMsg, errMsg, traceID string) {
	if ch == nil {
		return "failed", "", "助手未返回事件流", ""
	}
	for {
		if ctx.Err() != nil {
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return "timeout", finalMsg, "automation execution exceeded 3m timeout", traceID
			}
			return "failed", finalMsg, "任务已取消", traceID
		}
		select {
		case <-ctx.Done():
			continue
		case ev, ok := <-ch:
			if !ok {
				if status == "failed" || status == "awaiting_approval" {
					return
				}
				return "failed", finalMsg, "助手事件流在完成前中断", traceID
			}
			switch ev.Type {
			case core.EventMessage, core.EventArtifact:
				if canceled, _ := ev.Metadata["canceled"].(bool); canceled {
					status, errMsg = "failed", "任务已取消"
					continue
				}
				if status == "" && strings.TrimSpace(ev.Content) != "" {
					finalMsg = ev.Content
				}
			case core.EventError:
				status, errMsg = "failed", ev.Content
			case core.EventApprovalRequired:
				if status == "failed" {
					continue
				}
				status = "awaiting_approval"
				aid, _ := ev.Metadata["approval_id"].(string)
				finalMsg = fmt.Sprintf("定时任务触发了人工确认门控（审批单 %s）：%s，请在待审批队列中处理", aid, ev.Content)
			case core.EventDone:
				traceID, _ = ev.Metadata["trace_id"].(string)
				if status != "" {
					return
				}
				if strings.TrimSpace(finalMsg) == "" {
					return "failed", "", "助手未返回执行结果", traceID
				}
				return "success", finalMsg, "", traceID
			}
		}
	}
}
