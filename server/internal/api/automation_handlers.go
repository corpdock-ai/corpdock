package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/net/http/httpguts"
)

const automationScopeSQL = `($1::text='super_admin' OR ($1='dept_admin' AND $2::text<>'' AND t.owner_dept_id=$2 AND
	(t.agent_id IS NULL OR ` + db.AgentVisibleSQL + `)))`

func automationScopeArgs(p RequestPrincipal) []any {
	return []any{p.Role, p.DepartmentID, p.DeptChain}
}

func automationManager(w http.ResponseWriter, r *http.Request) (RequestPrincipal, bool) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() || (!p.IsSuperAdmin() && strings.TrimSpace(p.DepartmentID) == "") {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管和企业超级管理员可管理定时任务"})
		return p, false
	}
	return p, true
}

type automationInputError struct{ message string }

func (e *automationInputError) Error() string { return e.message }

var errAutomationAgent = errors.New("助手不存在、已停用或不在当前部门可用范围内")

func writeAutomationError(w http.ResponseWriter, err error) {
	code := http.StatusInternalServerError
	msg := "定时任务操作失败，请刷新后重试"
	var invalid *automationInputError
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		code, msg = http.StatusNotFound, "未找到可管理的定时任务"
	case errors.Is(err, gov.ErrAutomationRunning), errors.Is(err, gov.ErrAutomationUnavailable):
		code, msg = http.StatusConflict, err.Error()
	case errors.Is(err, gov.ErrSchedulerUnavailable):
		code, msg = http.StatusServiceUnavailable, err.Error()
	case errors.Is(err, errAutomationAgent):
		code, msg = http.StatusForbidden, err.Error()
	case errors.As(err, &invalid):
		code, msg = http.StatusBadRequest, invalid.Error()
	}
	writeJSON(w, code, map[string]string{"error": msg})
}

func validateCronExpr(expr string) error {
	_, err := gov.NextAutomationRuns(expr, time.Now(), 1)
	return err
}

func (s *Server) handleAutomationPreview(w http.ResponseWriter, r *http.Request) {
	if _, ok := automationManager(w, r); !ok {
		return
	}
	times, err := gov.NextAutomationRuns(r.URL.Query().Get("cron_expr"), time.Now(), 5)
	if err != nil {
		writeAutomationError(w, &automationInputError{err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"timezone": gov.AutomationTimezone, "next_runs": times})
}

const webhookMask = "********"

func validateWebhookTargets(targets []gov.WebhookTarget) error {
	if len(targets) > 10 {
		return errors.New("每个任务最多配置 10 个 Webhook")
	}
	for i, target := range targets {
		u, err := url.Parse(strings.TrimSpace(target.URL))
		if err != nil || u.User != nil || strings.Contains(target.URL, webhookMask) || security.ValidateServiceEndpointURL(target.URL) != nil {
			return fmt.Errorf("第 %d 个 Webhook 地址无效或不安全，请填写完整地址", i+1)
		}
		if len(target.Headers) > 20 {
			return errors.New("Webhook 请求头过多")
		}
		for k, v := range target.Headers {
			if !httpguts.ValidHeaderFieldName(k) || !httpguts.ValidHeaderFieldValue(v) || strings.EqualFold(k, "Host") || strings.EqualFold(k, "Content-Length") {
				return errors.New("Webhook 请求头无效")
			}
		}
	}
	return nil
}

func maskWebhookTargets(targets []gov.WebhookTarget) []gov.WebhookTarget {
	out := make([]gov.WebhookTarget, 0, len(targets))
	for _, t := range targets {
		if t.Secret != "" {
			t.Secret = webhookMask
		}
		t.URL = gov.AutomationWebhookDisplayURL(t.URL)
		t.Headers = nil
		out = append(out, t)
	}
	return out
}

func maskWebhookTargetsJSON(raw json.RawMessage) json.RawMessage {
	targets, err := gov.DecodeAutomationTargets(nil, raw)
	if err != nil {
		return json.RawMessage("[]")
	}
	b, _ := json.Marshal(maskWebhookTargets(targets))
	return b
}

// Recover hidden fields only from the existing target on this task. Changing
// destinations must never copy credentials or private headers to the new URL.
func mergeWebhookTargets(incoming, existing []gov.WebhookTarget) error {
	byID := map[string]gov.WebhookTarget{}
	for _, t := range existing {
		byID[t.ID] = t
	}
	for i := range incoming {
		t := &incoming[i]
		t.URL = strings.TrimSpace(t.URL)
		old, ok := byID[t.ID]
		if ok && (t.URL == old.URL || t.URL == gov.AutomationWebhookDisplayURL(old.URL)) {
			delete(byID, t.ID)
			t.URL = old.URL
			if t.Secret == "" || t.Secret == webhookMask {
				t.Secret = old.Secret
			}
			if t.Headers == nil {
				t.Headers = old.Headers
			}
		} else {
			t.ID = uuid.NewString()
			if t.Secret == webhookMask {
				t.Secret = ""
			}
		}
		t.Type = "webhook"
	}
	return validateWebhookTargets(incoming)
}

type automationInput struct {
	Name           *string             `json:"name"`
	AgentID        *string             `json:"agent_id"`
	CronExpr       *string             `json:"cron_expr"`
	SchedulePreset *string             `json:"schedule_preset"`
	Prompt         *string             `json:"prompt"`
	PushChannels   []string            `json:"push_channels"`
	WebhookTargets []gov.WebhookTarget `json:"webhook_targets"`
	Enabled        *bool               `json:"enabled"`
}

type automationRecord struct {
	ID            string              `json:"id"`
	Name          string              `json:"name"`
	AgentID       string              `json:"agent_id"`
	AgentName     string              `json:"agent_name"`
	AgentEnabled  bool                `json:"agent_enabled"`
	Expr          string              `json:"cron_expr"`
	Preset        string              `json:"schedule_preset"`
	Prompt        string              `json:"prompt"`
	Channels      []string            `json:"push_channels"`
	RawTargets    json.RawMessage     `json:"-"`
	Targets       []gov.WebhookTarget `json:"webhook_targets"`
	Enabled       bool                `json:"enabled"`
	Last          *time.Time          `json:"last_run_at"`
	Status        string              `json:"last_status"`
	Next          *time.Time          `json:"next_run_at"`
	RunCount      int                 `json:"run_count"`
	ScheduleError string              `json:"schedule_error,omitempty"`
	WebhookError  string              `json:"webhook_error,omitempty"`
}

const automationSelect = `
	SELECT t.id,t.name,COALESCE(t.agent_id,''),COALESCE(a.name,''),COALESCE(a.enabled,false),
	       t.cron_expr,t.schedule_preset,t.prompt,t.push_channels,t.webhook_targets,t.enabled,
	       t.last_run_at,t.last_status,t.next_run_at,t.schedule_error,
	       (SELECT count(*) FROM automation_runs r WHERE r.automation_id=t.id)
	FROM automation_tasks t LEFT JOIN agents a ON a.id=t.agent_id
	WHERE ` + automationScopeSQL

func scanAutomation(row pgx.Row) (automationRecord, error) {
	var t automationRecord
	err := row.Scan(&t.ID, &t.Name, &t.AgentID, &t.AgentName, &t.AgentEnabled, &t.Expr, &t.Preset, &t.Prompt,
		&t.Channels, &t.RawTargets, &t.Enabled, &t.Last, &t.Status, &t.Next, &t.ScheduleError, &t.RunCount)
	return t, err
}

func (s *Server) lookupAutomation(r *http.Request, p RequestPrincipal) (automationRecord, error) {
	return scanAutomation(s.store.Pool.QueryRow(r.Context(), automationSelect+" AND t.id=$4", append(automationScopeArgs(p), r.PathValue("id"))...))
}

func (s *Server) handleListAutomationsV7(w http.ResponseWriter, r *http.Request) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), automationSelect+" ORDER BY t.created_at DESC", automationScopeArgs(p)...)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (automationRecord, error) {
		task, err := scanAutomation(row)
		if err != nil {
			return task, err
		}
		targets, err := gov.DecodeAutomationTargets(s.vault, task.RawTargets)
		if err != nil {
			task.WebhookError = "无法读取已保存的 Webhook 配置"
		}
		task.Targets = maskWebhookTargets(targets)
		return task, nil
	})
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "timezone": gov.AutomationTimezone})
}

func (s *Server) handleCreateAutomationV7(w http.ResponseWriter, r *http.Request) {
	s.saveAutomation(w, r, true)
}
func (s *Server) handleUpdateAutomationV7(w http.ResponseWriter, r *http.Request) {
	s.saveAutomation(w, r, false)
}

func (s *Server) saveAutomation(w http.ResponseWriter, r *http.Request, create bool) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	var input automationInput
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(&input); err != nil || dec.Decode(new(any)) != io.EOF || (!create && input.Name == nil && input.AgentID == nil && input.CronExpr == nil && input.SchedulePreset == nil && input.Prompt == nil && input.PushChannels == nil && input.WebhookTargets == nil && input.Enabled == nil) {
		writeAutomationError(w, &automationInputError{"请提供有效的定时任务字段"})
		return
	}
	ctx := r.Context()
	task := automationRecord{ID: "auto-" + uuid.NewString(), Expr: "0 9 * * 1-5", Preset: "custom", Channels: []string{"web"}, Enabled: true, RawTargets: json.RawMessage("[]")}
	err := pgx.BeginFunc(ctx, s.store.Pool, func(tx pgx.Tx) error {
		if !create {
			current, err := scanAutomation(tx.QueryRow(ctx, automationSelect+" AND t.id=$4 FOR UPDATE OF t", append(automationScopeArgs(p), r.PathValue("id"))...))
			if err != nil {
				return err
			}
			task = current
		}
		for _, field := range []struct {
			src *string
			dst *string
		}{
			{input.Name, &task.Name}, {input.AgentID, &task.AgentID}, {input.CronExpr, &task.Expr}, {input.SchedulePreset, &task.Preset}, {input.Prompt, &task.Prompt},
		} {
			if field.src != nil {
				*field.dst = strings.TrimSpace(*field.src)
			}
		}
		if input.Enabled != nil {
			task.Enabled = *input.Enabled
		}
		if (create || task.Enabled || input.Name != nil || input.Prompt != nil) && (strings.TrimSpace(task.Name) == "" || strings.TrimSpace(task.Prompt) == "") {
			return &automationInputError{"任务名称和执行指令不能为空"}
		}
		if create || input.AgentID != nil || task.Enabled {
			if task.AgentID == "" {
				return &automationInputError{"请选择任务助手"}
			}
			var allowed bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM agents a WHERE a.id=$4 AND `+db.AgentInvokeSQL+`)`,
				append(automationScopeArgs(p), task.AgentID)...).Scan(&allowed); err != nil {
				return err
			}
			if !allowed {
				return errAutomationAgent
			}
		}
		if input.PushChannels != nil {
			task.Channels = []string{}
			for _, v := range input.PushChannels {
				if !slices.Contains([]string{"web", "feishu", "dingtalk", "wecom"}, v) {
					return &automationInputError{"不支持的通知渠道"}
				}
				if !slices.Contains(task.Channels, v) {
					task.Channels = append(task.Channels, v)
				}
			}
			if len(task.Channels) == 0 {
				task.Channels = []string{"web"}
			}
		}
		if input.WebhookTargets != nil {
			old, err := gov.DecodeAutomationTargets(s.vault, task.RawTargets)
			if err != nil {
				return err
			}
			if err := mergeWebhookTargets(input.WebhookTargets, old); err != nil {
				return &automationInputError{err.Error()}
			}
			task.RawTargets, err = gov.EncodeAutomationTargets(s.vault, input.WebhookTargets)
			if err != nil {
				return err
			}
		}
		if task.Enabled || create || input.CronExpr != nil {
			next, err := gov.NextAutomationRuns(task.Expr, time.Now(), 1)
			if err != nil {
				return &automationInputError{err.Error()}
			}
			task.ScheduleError = ""
			if task.Enabled && (task.Next == nil || input.CronExpr != nil) {
				task.Next = &next[0]
			}
		}
		if !task.Enabled {
			task.Next = nil
		}
		if task.Enabled && s.scheduler == nil {
			return gov.ErrSchedulerUnavailable
		}
		if create {
			dept := p.DepartmentID
			if p.IsSuperAdmin() {
				dept = ""
			}
			_, err := tx.Exec(ctx, `INSERT INTO automation_tasks
				(id,name,agent_id,cron_expr,schedule_preset,prompt,push_channels,webhook_targets,enabled,next_run_at,creator_user_id,owner_dept_id)
				VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12)`,
				task.ID, task.Name, task.AgentID, task.Expr, task.Preset, task.Prompt, task.Channels, task.RawTargets, task.Enabled, task.Next, p.UserID, dept)
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE automation_tasks SET name=$2,agent_id=NULLIF($3,''),cron_expr=$4,schedule_preset=$5,
			prompt=$6,push_channels=$7::jsonb,webhook_targets=$8::jsonb,enabled=$9,next_run_at=$10,schedule_error=$11 WHERE id=$1`,
			task.ID, task.Name, task.AgentID, task.Expr, task.Preset, task.Prompt, task.Channels, task.RawTargets, task.Enabled, task.Next, task.ScheduleError)
		return err
	})
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	code, action, status := http.StatusOK, "update_automation", "updated"
	if create {
		code, action, status = http.StatusCreated, "create_automation", "created"
	}
	s.audit(ctx, r, action, "automation", task.ID, map[string]any{"enabled": task.Enabled, "cron": task.Expr})
	writeJSON(w, code, map[string]any{"id": task.ID, "name": task.Name, "enabled": task.Enabled, "status": status, "next_run_at": task.Next, "timezone": gov.AutomationTimezone})
}

func (s *Server) handleDeleteAutomationV7(w http.ResponseWriter, r *http.Request) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	err := pgx.BeginFunc(r.Context(), s.store.Pool, func(tx pgx.Tx) error {
		if _, err := scanAutomation(tx.QueryRow(r.Context(), automationSelect+" AND t.id=$4 FOR UPDATE OF t", append(automationScopeArgs(p), id)...)); err != nil {
			return err
		}
		tag, err := tx.Exec(r.Context(), `DELETE FROM automation_tasks WHERE id=$1 AND NOT EXISTS
			(SELECT 1 FROM automation_runs WHERE automation_id=$1 AND status='running')`, id)
		if err == nil && tag.RowsAffected() == 0 {
			return gov.ErrAutomationRunning
		}
		return err
	})
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	s.audit(r.Context(), r, "delete_automation", "automation", id, nil)
	writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
}

func (s *Server) handleRunAutomationNow(w http.ResponseWriter, r *http.Request) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	task, err := s.lookupAutomation(r, p)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	run, err := s.scheduler.RunManual(r.Context(), task.ID)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	s.audit(r.Context(), r, "run_automation", "automation", task.ID, map[string]any{"session_id": run.SessionID, "run_id": run.RunID})
	writeJSON(w, http.StatusAccepted, run)
}

func (s *Server) handleListAutomationRuns(w http.ResponseWriter, r *http.Request) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	task, err := s.lookupAutomation(r, p)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id,automation_id,agent_id,session_id,trace_id,trigger_type,status,duration_ms,
		       result_summary,error_msg,webhook_status,webhook_detail,created_at,finished_at
		FROM automation_runs WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 50`, task.ID)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (map[string]any, error) {
		var id, aid, agid, sid, tid, trig, st, sum, emsg, whst string
		var dur int
		var detail []gov.WebhookDeliveryResult
		var created time.Time
		var finished *time.Time
		if err := row.Scan(&id, &aid, &agid, &sid, &tid, &trig, &st, &dur, &sum, &emsg, &whst, &detail, &created, &finished); err != nil {
			return nil, err
		}
		for i, d := range detail {
			if strings.HasPrefix(d.URL, "im://") {
				detail[i].URL = strings.SplitN(d.URL, " ", 2)[0]
			} else if d.URL != "" {
				detail[i].URL = gov.AutomationWebhookDisplayURL(d.URL)
			}
			if d.Error != "" {
				detail[i].Error = "推送未送达，请检查通知配置"
			}
		}
		return map[string]any{
			"id": id, "automation_id": aid, "agent_id": agid, "session_id": sid, "trace_id": tid, "trigger_type": trig,
			"status": st, "duration_ms": dur, "result_summary": sum, "error_msg": emsg, "webhook_status": whst,
			"webhook_detail": detail, "created_at": created, "finished_at": finished,
		}, nil
	})
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleTestAutomationWebhook(w http.ResponseWriter, r *http.Request) {
	p, ok := automationManager(w, r)
	if !ok {
		return
	}
	task, err := s.lookupAutomation(r, p)
	if err != nil {
		writeAutomationError(w, err)
		return
	}
	// Only an empty body or {} means "send to the saved targets". A malformed
	// custom ping must never send to every production endpoint by accident.
	var raw json.RawMessage
	dec := json.NewDecoder(r.Body)
	err = dec.Decode(&raw)
	var fields map[string]json.RawMessage
	if !errors.Is(err, io.EOF) && (err != nil || dec.Decode(new(any)) != io.EOF || json.Unmarshal(raw, &fields) != nil || fields == nil) {
		writeAutomationError(w, &automationInputError{"Webhook 测试参数无效"})
		return
	}
	var targets []gov.WebhookTarget
	if len(fields) > 0 {
		var body gov.WebhookTarget
		custom := json.NewDecoder(bytes.NewReader(raw))
		custom.DisallowUnknownFields()
		if custom.Decode(&body) != nil || strings.TrimSpace(body.URL) == "" {
			writeAutomationError(w, &automationInputError{"Webhook 测试参数无效，请填写完整地址"})
			return
		}
		if body.Secret == webhookMask {
			writeAutomationError(w, &automationInputError{"请填写测试密钥"})
			return
		}
		targets = []gov.WebhookTarget{body}
	} else {
		targets, err = gov.DecodeAutomationTargets(s.vault, task.RawTargets)
		if err != nil {
			writeAutomationError(w, err)
			return
		}
	}
	if len(targets) == 0 {
		writeAutomationError(w, &automationInputError{"该任务未配置 Webhook"})
		return
	}
	if err := validateWebhookTargets(targets); err != nil {
		writeAutomationError(w, &automationInputError{err.Error()})
		return
	}
	for i := range targets {
		targets[i].Events = nil
	}
	status, details := gov.DeliverAutomationWebhooks(r.Context(), targets, gov.WebhookPayload{
		Event: "task_success", TaskID: task.ID, TaskName: task.Name, RunID: "run-ping", Status: "success",
		Result: "CorpDock Webhook 连通性测试", Timestamp: time.Now().UnixMilli(),
	}, false)
	s.audit(r.Context(), r, "test_automation_webhook", "automation", task.ID, map[string]any{"status": status})
	writeJSON(w, http.StatusOK, map[string]any{"ok": status == "success", "status": status, "details": details, "results": details})
}
