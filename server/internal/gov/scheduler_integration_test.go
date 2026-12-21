package gov

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Only a dedicated test database is eligible. A separate schema lets several
// connections contend for the same task without sharing data with other tests.
func automationStore(t *testing.T) *db.Store {
	t.Helper()
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires CORPDOCK_TEST_DATABASE_URL")
	}
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "automation_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	config.ConnConfig.RuntimeParams["search_path"] = schema
	config.MaxConns = 8
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := pool.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	for _, path := range []string{"testdata/automation.sql", "../db/migrations/032_automation_scope.sql", "../db/migrations/032_automation_scope.sql"} {
		src, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(t.Context(), string(src)); err != nil {
			t.Fatal(err)
		}
	}
	return &db.Store{Pool: pool}
}

type automationRunner struct {
	core.AgentEngine
	run func(core.RunRequest) <-chan core.AgentEvent
}

func (a automationRunner) Run(_ context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	return a.run(req), nil
}

func TestAutomationReloadPreservesLegacyAndRecoversInterruptedRuns(t *testing.T) {
	store := automationStore(t)
	_, err := store.Pool.Exec(t.Context(), `
		INSERT INTO automation_tasks (id,name,agent_id,enabled,cron_expr,next_run_at,last_status,last_run_at) VALUES
		 ('paused','Paused','shared',false,'* * * * *',NOW(),'idle',NULL),
		 ('broken','Broken','shared',true,'0 0 31 2 *',NOW(),'idle',NULL),
		 ('old','Old','shared',false,'* * * * *',NULL,'running',NOW()-INTERVAL '6 minutes'),
		 ('orphan','Orphan','shared',false,'* * * * *',NULL,'running',NOW()-INTERVAL '6 minutes'),
		 ('active','Active','shared',false,'* * * * *',NULL,'running',NOW()-INTERVAL '1 minute');
		INSERT INTO automation_runs(id,automation_id,created_at) VALUES
		 ('interrupted','old',NOW()-INTERVAL '6 minutes'),('recent','active',NOW()-INTERVAL '1 minute')`)
	if err != nil {
		t.Fatal(err)
	}
	s := NewAutomationScheduler(store, nil)
	defer s.Stop()
	if err := s.Reload(t.Context()); err != nil {
		t.Fatal(err)
	}
	var legacyNext time.Time
	var paused, broken, timeout, recent, orphan bool
	err = store.Pool.QueryRow(t.Context(), `
		SELECT (SELECT next_run_at FROM automation_tasks WHERE id='legacy' AND owner_dept_id='' AND creator_user_id='user-admin'),
		 (SELECT next_run_at IS NULL FROM automation_tasks WHERE id='paused'),
		 (SELECT next_run_at IS NULL AND schedule_error<>'' FROM automation_tasks WHERE id='broken'),
		 (SELECT last_status='timeout' AND status='timeout' AND error_msg<>'' AND finished_at IS NOT NULL FROM automation_tasks t JOIN automation_runs r ON r.automation_id=t.id WHERE t.id='old'),
		 (SELECT last_status='running' AND status='running' AND finished_at IS NULL FROM automation_tasks t JOIN automation_runs r ON r.automation_id=t.id WHERE t.id='active'),
		 (SELECT last_status='timeout' FROM automation_tasks WHERE id='orphan')`).Scan(&legacyNext, &paused, &broken, &timeout, &recent, &orphan)
	if err != nil || legacyNext.UTC().Hour() != 1 || !paused || !broken || !timeout || !recent || !orphan {
		t.Fatalf("reload: legacy=%v paused=%v broken=%v timeout=%v recent=%v orphan=%v err=%v", legacyNext, paused, broken, timeout, recent, orphan, err)
	}
}

func insertDueAutomation(t *testing.T, store *db.Store) time.Time {
	t.Helper()
	var slot time.Time
	err := store.Pool.QueryRow(t.Context(), `INSERT INTO automation_tasks(id,name,agent_id,creator_user_id,owner_dept_id,next_run_at)
		VALUES('task','Team A','shared','manager','a',NOW()-INTERVAL '1 minute') RETURNING next_run_at`).Scan(&slot)
	if err != nil {
		t.Fatal(err)
	}
	return slot
}

func waitAutomationResult(t *testing.T, store *db.Store, runID, want string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		var status, last string
		var finished bool
		err := store.Pool.QueryRow(t.Context(), `SELECT status,last_status,finished_at IS NOT NULL FROM automation_runs r
			JOIN automation_tasks t ON t.id=r.automation_id WHERE r.id=$1`, runID).Scan(&status, &last, &finished)
		if err != nil {
			t.Fatal(err)
		}
		if finished && status == want && last == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("run %s got %s last=%s finished=%v, want %s", runID, status, last, finished, want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAutomationSingleClaimAcrossReplicas(t *testing.T) {
	store := automationStore(t)
	slot := insertDueAutomation(t, store)
	events := make(chan core.AgentEvent, 2)
	defer close(events)
	requests := make(chan core.RunRequest, 12)
	stub := automationRunner{run: func(req core.RunRequest) <-chan core.AgentEvent {
		requests <- req
		return events
	}}
	replicas := []*AutomationScheduler{NewAutomationScheduler(store, stub), NewAutomationScheduler(store, stub)}
	type claim struct {
		run AutomationRun
		err error
	}
	start := make(chan struct{})
	out := make(chan claim, 10)
	for i := range cap(out) {
		go func() {
			<-start
			run, err := replicas[i%2].claim(t.Context(), "task", &slot)
			out <- claim{run, err}
		}()
	}
	close(start)
	var won int
	var run AutomationRun
	for range cap(out) {
		result := <-out
		if result.err == nil {
			won++
			run = result.run
		} else if !errors.Is(result.err, pgx.ErrNoRows) {
			t.Errorf("unexpected claim error %v", result.err)
		}
	}
	if won != 1 {
		t.Fatalf("got %d winners", won)
	}
	select {
	case req := <-requests:
		if req.UserID != "manager" || req.DepartmentID != "a" || req.Channel != "cron" || req.SessionID != run.SessionID {
			t.Fatalf("wrong execution identity %+v", req)
		}
	case <-time.After(time.Second):
		t.Fatal("missing execution")
	}
	if _, err := replicas[1].RunManual(t.Context(), "task"); !errors.Is(err, ErrAutomationRunning) {
		t.Fatalf("manual overlap: %v", err)
	}
	events <- core.AgentEvent{Type: core.EventMessage, Content: "OK"}
	events <- core.AgentEvent{Type: core.EventDone}
	waitAutomationResult(t, store, run.RunID, "success")
	if _, err := replicas[0].claim(t.Context(), "task", &slot); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("replayed slot: %v", err)
	}
	var count int
	err := store.Pool.QueryRow(t.Context(), `SELECT count(*) FROM automation_runs r JOIN automation_tasks t ON t.id=r.automation_id
		WHERE t.id='task' AND t.next_run_at>$1 AND r.trigger_type='cron' AND r.result_summary='OK'`, slot).Scan(&count)
	if err != nil || count != 1 || len(requests) != 0 {
		t.Fatalf("runs=%d unexpected invocations=%d err=%v", count, len(requests), err)
	}
}

func TestAutomationDueSlotHonorsPauseAndReschedule(t *testing.T) {
	store := automationStore(t)
	slot := insertDueAutomation(t, store)
	var calls atomic.Int32
	s := NewAutomationScheduler(store, automationRunner{run: func(core.RunRequest) <-chan core.AgentEvent {
		calls.Add(1)
		events := make(chan core.AgentEvent, 2)
		events <- core.AgentEvent{Type: core.EventMessage, Content: "done"}
		events <- core.AgentEvent{Type: core.EventDone}
		close(events)
		return events
	}})
	for _, edit := range []string{
		"UPDATE automation_tasks SET enabled=false WHERE id='task'",
		"UPDATE automation_tasks SET enabled=true,next_run_at=NOW()+INTERVAL '1 day' WHERE id='task'",
	} {
		if _, err := store.Pool.Exec(t.Context(), edit); err != nil {
			t.Fatal(err)
		}
		if _, err := s.claim(t.Context(), "task", &slot); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatalf("stale slot ran after %s: %v", edit, err)
		}
		if err := s.dispatchDue(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	// No IM channel is configured in the test DB: a successful agent result
	// and a failed delivery should be visible independently.
	if _, err := store.Pool.Exec(t.Context(), `UPDATE automation_tasks SET next_run_at=$1,push_channels='["web","feishu"]' WHERE id='task'`, slot); err != nil {
		t.Fatal(err)
	}
	if err := s.dispatchDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	var id string
	if err := store.Pool.QueryRow(t.Context(), "SELECT id FROM automation_runs WHERE automation_id='task'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	waitAutomationResult(t, store, id, "success")
	var delivered string
	var count int
	err := store.Pool.QueryRow(t.Context(), `SELECT count(*),min(webhook_status) FROM automation_runs WHERE automation_id='task'`).Scan(&count, &delivered)
	if err != nil || calls.Load() != 1 || count != 1 || delivered != "failed" {
		t.Fatalf("calls=%d history=%d delivery=%s err=%v", calls.Load(), count, delivered, err)
	}
}

func TestAutomationRefusesRevokedCreatorOrAssistant(t *testing.T) {
	store := automationStore(t)
	insertDueAutomation(t, store)
	var calls atomic.Int32
	s := NewAutomationScheduler(store, automationRunner{run: func(core.RunRequest) <-chan core.AgentEvent {
		calls.Add(1)
		return nil
	}})
	for _, revoke := range []string{
		`UPDATE users SET status='disabled' WHERE id='manager'`,
		`UPDATE users SET status='active',role='member' WHERE id='manager'`,
		`UPDATE users SET role='dept_admin',department_id='b' WHERE id='manager'`,
		`UPDATE users SET department_id='a' WHERE id='manager'; UPDATE agents SET enabled=false WHERE id='shared'`,
		`UPDATE agents SET enabled=true,publish_scope='specific_depts',allowed_dept_ids='{b}' WHERE id='shared'`,
		`DELETE FROM agents WHERE id='shared'`,
	} {
		if _, err := store.Pool.Exec(t.Context(), revoke); err != nil {
			t.Fatal(err)
		}
		run, err := s.RunManual(t.Context(), "task")
		if !errors.Is(err, ErrAutomationUnavailable) || run.SessionID != "" || run.Status != "failed" {
			t.Fatalf("%s: %+v %v", revoke, run, err)
		}
		waitAutomationResult(t, store, run.RunID, "failed")
		var reason string
		if err := store.Pool.QueryRow(t.Context(), "SELECT error_msg FROM automation_runs WHERE id=$1", run.RunID).Scan(&reason); err != nil || reason == "" {
			t.Fatalf("missing reason %v", err)
		}
	}
	if calls.Load() != 0 {
		t.Fatal("invalid task executed")
	}
}

func TestAutomationClaimRollbackAndPanic(t *testing.T) {
	store := automationStore(t)
	slot := insertDueAutomation(t, store)
	var calls atomic.Int32
	s := NewAutomationScheduler(store, automationRunner{run: func(core.RunRequest) <-chan core.AgentEvent {
		calls.Add(1)
		panic("private-run-detail")
	}})
	if _, err := store.Pool.Exec(t.Context(), `ALTER TABLE automation_runs ADD CONSTRAINT reject_history CHECK(false) NOT VALID`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.claim(t.Context(), "task", &slot); err == nil {
		t.Fatal("run started despite history failure")
	}
	if _, err := store.Pool.Exec(t.Context(), `ALTER TABLE automation_runs DROP CONSTRAINT reject_history`); err != nil {
		t.Fatal(err)
	}
	run, err := s.claim(t.Context(), "task", &slot)
	if err != nil {
		t.Fatalf("slot lost after rollback: %v", err)
	}
	waitAutomationResult(t, store, run.RunID, "failed")
	var msg string
	err = store.Pool.QueryRow(t.Context(), "SELECT error_msg FROM automation_runs WHERE id=$1", run.RunID).Scan(&msg)
	if err != nil || msg == "" || strings.Contains(msg, "private-run-detail") || calls.Load() != 1 {
		t.Fatalf("calls=%d msg=%s err=%v", calls.Load(), msg, err)
	}
}
