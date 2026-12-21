package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
)

type automationAgentStub struct {
	core.AgentEngine
	requests chan core.RunRequest
	events   chan core.AgentEvent
}

func (a *automationAgentStub) Run(ctx context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	a.requests <- req
	return a.events, nil
}

func automationAPIFixture(t *testing.T) (*Server, *automationAgentStub) {
	t.Helper()
	fixture, err := os.ReadFile("../gov/testdata/automation.sql")
	if err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile("../db/migrations/032_automation_scope.sql")
	if err != nil {
		t.Fatal(err)
	}
	s := temporaryPostgresServer(t, strings.ReplaceAll(string(fixture), "CREATE TABLE", "CREATE TEMP TABLE")+string(migration))
	stub := &automationAgentStub{requests: make(chan core.RunRequest, 2), events: make(chan core.AgentEvent, 3)}
	s.vault = crypto.NewVault("ephemeral-automation-test-only")
	s.scheduler = gov.NewAutomationScheduler(s.store, stub).WithVault(s.vault)
	t.Cleanup(s.scheduler.Stop)
	return s, stub
}

var testAutomationOwner = RequestPrincipal{UserID: "manager", Role: "dept_admin", DepartmentID: "a", DeptChain: []string{"a", "dept-root"}}

func callAutomation(t *testing.T, p RequestPrincipal, h http.HandlerFunc, id, body string, status int) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.WithValue(t.Context(), principalCtxKey{}, p), 3*time.Second)
	defer cancel()
	req := httptest.NewRequestWithContext(ctx, "POST", "/api/v1/automations", strings.NewReader(body))
	req.SetPathValue("id", id)
	rec := httptest.NewRecorder()
	h(rec, req)
	if rec.Code != status {
		t.Fatalf("task %q expected %d, received %d %s", id, status, rec.Code, rec.Body)
	}
	return rec.Body.String()
}

func createTestAutomation(t *testing.T, s *Server, body string) automationRecord {
	t.Helper()
	var task automationRecord
	result := callAutomation(t, testAutomationOwner, s.handleCreateAutomationV7, "", body, 201)
	if err := json.Unmarshal([]byte(result), &task); err != nil || task.ID == "" {
		t.Fatalf("bad creation: %s", result)
	}
	return task
}

func TestAutomationScopedLifecycleAndHealth(t *testing.T) {
	s, _ := automationAPIFixture(t)
	owner := testAutomationOwner
	foreign := RequestPrincipal{UserID: "other", Role: "dept_admin", DepartmentID: "b", DeptChain: []string{"b", "dept-root"}}
	admin := RequestPrincipal{UserID: "user-admin", Role: "super_admin"}
	member := RequestPrincipal{UserID: "staff", Role: "member", DepartmentID: "a"}
	task := createTestAutomation(t, s, `{"name":"Team A","agent_id":"shared","prompt":"Compile","cron_expr":"0 9 * * *"}`)
	if task.Next == nil || task.Next.UTC().Hour() != 1 {
		t.Fatalf("wrong scheduled instant: %v", task.Next)
	}
	for _, agent := range []string{"private", "missing", "disabled", "draft"} {
		callAutomation(t, owner, s.handleCreateAutomationV7, "", `{"name":"Bad","agent_id":"`+agent+`","prompt":"Compile"}`, 403)
		callAutomation(t, owner, s.handleUpdateAutomationV7, task.ID, `{"agent_id":"`+agent+`"}`, 403)
	}
	for _, body := range []string{`{"name":" " ,"agent_id":"shared","prompt":"P"}`, `{"name":"Missing Agent","prompt":"P"}`, `{"name":"Bad Cron","agent_id":"shared","prompt":"P","cron_expr":"0 0 31 2 *"}`} {
		callAutomation(t, owner, s.handleCreateAutomationV7, "", body, 400)
	}
	for _, handler := range []http.HandlerFunc{s.handleRunAutomationNow, s.handleListAutomationRuns, s.handleUpdateAutomationV7, s.handleTestAutomationWebhook, s.handleDeleteAutomationV7} {
		callAutomation(t, member, handler, task.ID, `{"enabled":false}`, 403)
		callAutomation(t, foreign, handler, task.ID, `{"enabled":false}`, 404)
		callAutomation(t, owner, handler, "legacy", `{"enabled":false}`, 404)
		callAutomation(t, admin, handler, "missing", `{"enabled":false}`, 404)
	}
	callAutomation(t, member, s.handleListAutomationsV7, "", "", 403)
	if got := callAutomation(t, foreign, s.handleListAutomationsV7, "", "", 200); !strings.Contains(got, `"items":[]`) {
		t.Fatalf("foreign task leaked %s", got)
	}
	if got := callAutomation(t, admin, s.handleListAutomationsV7, "", "", 200); !strings.Contains(got, "Legacy Task") || !strings.Contains(got, "Team A") {
		t.Fatalf("missing admin tasks %s", got)
	}
	if got := callAutomation(t, owner, s.handleUpdateAutomationV7, task.ID, `{"enabled":false}`, 200); !strings.Contains(got, `"next_run_at":null`) {
		t.Fatalf("paused task kept next-run %s", got)
	}
	callAutomation(t, owner, s.handleUpdateAutomationV7, task.ID, `{"cron_expr":"  "}`, 400)
	callAutomation(t, owner, s.handleUpdateAutomationV7, task.ID, `{"name":"Edited","cron_expr":"0 18 * * *","enabled":true}`, 200)
	if got := callAutomation(t, owner, s.handleListAutomationsV7, "", "", 200); !strings.Contains(got, "Edited") || strings.Contains(got, "Legacy Task") {
		t.Fatalf("wrong owner listing %s", got)
	}
	_, err := s.store.Pool.Exec(t.Context(), `INSERT INTO automation_runs(id,automation_id,status) VALUES ('one',$1,'timeout'),('two','legacy','failed')`, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []RequestPrincipal{owner, foreign, member} {
		got := callAutomation(t, p, s.handleAutomationHealth, "", "", 200)
		want := 0
		if p.UserID == owner.UserID {
			want = 1
		}
		var counts struct {
			Tasks  int `json:"total_tasks"`
			Failed int `json:"failed_runs_7d"`
		}
		if err := json.Unmarshal([]byte(got), &counts); err != nil || counts.Tasks != want || counts.Failed != want {
			t.Fatalf("health scope %s", got)
		}
	}
	callAutomation(t, owner, s.handleDeleteAutomationV7, task.ID, "", 200)
	callAutomation(t, owner, s.handleDeleteAutomationV7, task.ID, "", 404)
}

func TestAutomationPreviewUsesSchedulerTimezone(t *testing.T) {
	for expr, want := range map[string]int{"0 9 * * *": 200, "0 0 31 2 *": 400, "@every 1s": 400, "0 9 * * 7": 400} {
		req := httptest.NewRequestWithContext(context.WithValue(t.Context(), principalCtxKey{}, testAutomationOwner), "GET", "/api/v1/automations/preview?cron_expr="+url.QueryEscape(expr), nil)
		rec := httptest.NewRecorder()
		(&Server{}).handleAutomationPreview(rec, req)
		if rec.Code != want {
			t.Fatalf("%q got %s", expr, rec.Body)
		}
		if want == 200 {
			var result struct {
				Zone string      `json:"timezone"`
				Runs []time.Time `json:"next_runs"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.Zone != "Asia/Shanghai" || len(result.Runs) != 5 || result.Runs[0].UTC().Hour() != 1 {
				t.Fatalf("preview %s", rec.Body)
			}
		}
	}
}

func TestAutomationManualTrialRecordsBeforeExecution(t *testing.T) {
	s, stub := automationAPIFixture(t)
	p := testAutomationOwner
	task := createTestAutomation(t, s, `{"name":"Preview","agent_id":"shared","prompt":"Trial","enabled":false,"push_channels":["web","wecom"],"webhook_targets":[{"url":"http://127.0.0.1:1/synthetic"}]}`)
	var run gov.AutomationRun
	raw := callAutomation(t, p, s.handleRunAutomationNow, task.ID, "", 202)
	if err := json.Unmarshal([]byte(raw), &run); err != nil || run.RunID == "" || run.Status != "running" {
		t.Fatalf("manual run %s", raw)
	}
	select {
	case req := <-stub.requests:
		if req.UserID != "manager" || req.DepartmentID != "a" || req.AgentID != "shared" || req.SessionID != run.SessionID || req.Prompt != "Trial" {
			t.Fatalf("wrong task identity %+v", req)
		}
	case <-time.After(time.Second):
		t.Fatal("agent did not start")
	}
	if history := callAutomation(t, p, s.handleListAutomationRuns, task.ID, "", 200); !strings.Contains(history, run.RunID) || !strings.Contains(history, `"status":"running"`) {
		t.Fatalf("missing run %s", history)
	}
	callAutomation(t, p, s.handleRunAutomationNow, task.ID, "", 409)
	callAutomation(t, p, s.handleDeleteAutomationV7, task.ID, "", 409)
	stub.events <- core.AgentEvent{Type: core.EventMessage, Content: "Finished"}
	stub.events <- core.AgentEvent{Type: core.EventDone, Metadata: map[string]any{"trace_id": "trace-test"}}
	close(stub.events)
	deadline := time.Now().Add(3 * time.Second)
	for {
		history := callAutomation(t, p, s.handleListAutomationRuns, task.ID, "", 200)
		if strings.Contains(history, `"status":"success"`) && strings.Contains(history, "trace-test") && strings.Contains(history, `"webhook_status":"skipped"`) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("unexpected terminal run %s", history)
		}
		time.Sleep(5 * time.Millisecond)
	}
	s.scheduler = nil
	callAutomation(t, p, s.handleRunAutomationNow, task.ID, "", 503)
}

func TestAutomationWebhookSecretsStayOnOriginalTaskAndTarget(t *testing.T) {
	s, _ := automationAPIFixture(t)
	p := testAutomationOwner
	task := createTestAutomation(t, s, `{"name":"Notify","agent_id":"shared","prompt":"Task","webhook_targets":[{"url":"https://example.invalid/private-path?key=private-token","secret":"private-key","headers":{"X-Token":"private-header"}}]}`)
	read := func() []gov.WebhookTarget {
		var raw json.RawMessage
		if err := s.store.Pool.QueryRow(t.Context(), `SELECT webhook_targets FROM automation_tasks WHERE id=$1`, task.ID).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), "private-") {
			t.Fatal("plaintext webhook saved")
		}
		targets, err := gov.DecodeAutomationTargets(s.vault, raw)
		if err != nil || len(targets) != 1 {
			t.Fatalf("cannot decode target %v", err)
		}
		return targets
	}
	_ = read()
	list := callAutomation(t, p, s.handleListAutomationsV7, "", "", 200)
	var data struct {
		Items []automationRecord `json:"items"`
	}
	if err := json.Unmarshal([]byte(list), &data); err != nil || len(data.Items) != 1 || len(data.Items[0].Targets) != 1 || strings.Contains(list, "private-") {
		t.Fatalf("unsafe target list %s", list)
	}
	targets := data.Items[0].Targets
	if targets[0].ID == "" || targets[0].Secret != webhookMask {
		t.Fatalf("missing placeholder %+v", targets)
	}
	update := func() {
		raw, _ := json.Marshal(map[string]any{"webhook_targets": targets})
		callAutomation(t, p, s.handleUpdateAutomationV7, task.ID, string(raw), 200)
	}
	targets[0].Secret = ""
	update()
	if got := read()[0]; got.Secret != "private-key" || got.Headers["X-Token"] != "private-header" {
		t.Fatal("unchanged credentials lost")
	}
	targets[0].URL = "https://other.invalid/new"
	update()
	if got := read()[0]; got.Secret != "" || len(got.Headers) != 0 {
		t.Fatal("original secrets forwarded to new destination")
	}
	for _, invalid := range []string{`{`, `{"url":"file:///ignored"}`, `{"url":""}`, `{"secret":"oops"}`, `null`, `{}{}`} {
		callAutomation(t, p, s.handleTestAutomationWebhook, task.ID, invalid, 400)
	}
}
