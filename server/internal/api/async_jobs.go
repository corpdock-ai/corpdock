package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

var asyncJobStartMu sync.Mutex

type AsyncJobRecord struct {
	ID          string          `json:"id"`
	JobType     string          `json:"job_type"`
	ResourceID  string          `json:"resource_id"`
	Status      string          `json:"status"` // queued | running | completed | failed
	ProgressPct int             `json:"progress_pct"`
	Stage       string          `json:"stage"`
	Message     string          `json:"message"`
	ResultJSON  json.RawMessage `json:"result,omitempty"`
	Error       string          `json:"error,omitempty"`
	CreatedBy   string          `json:"created_by"`
	StartedAt   time.Time       `json:"started_at"`
	FinishedAt  *time.Time      `json:"finished_at,omitempty"`
	UpdatedAt   time.Time       `json:"updated_at"`
}

func (s *Server) recoverStaleAsyncJobs() {
	if s == nil || s.store == nil || s.store.Pool == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _ = s.store.Pool.Exec(ctx, `
		UPDATE async_jobs
		SET status='failed', error='服务重启导致后台任务中断，请重新发起', finished_at=NOW(), updated_at=NOW()
		WHERE status IN ('queued','running')
	`)
	_, _ = s.store.Pool.Exec(ctx, `
		UPDATE wiki_spaces
		SET status='ready', progress_note='上次后台生成因服务重启中断，可随时重新点击生成', updated_at=NOW()
		WHERE status='generating'
	`)
}

// startOrAttachAsyncJob deduplicates active jobs for the same (jobType, resourceID) so rapid double-clicks
// or page refreshes attach cleanly to the running background task instead of spawning duplicate LLM calls.
func (s *Server) startOrAttachAsyncJob(ctx context.Context, jobType, resourceID, createdBy, stage, message string) (AsyncJobRecord, bool, error) {
	asyncJobStartMu.Lock()
	defer asyncJobStartMu.Unlock()
	if existing, ok := s.getLatestAsyncJob(ctx, jobType, resourceID); ok && (existing.Status == "running" || existing.Status == "queued") {
		// Treat jobs stale for >20 minutes as dead so users are never permanently stuck
		if time.Since(existing.UpdatedAt) < 20*time.Minute {
			return existing, true, nil
		}
		_, _ = s.store.Pool.Exec(ctx, `UPDATE async_jobs SET status='failed', error='任务超时未响应', finished_at=NOW(), updated_at=NOW() WHERE id=$1`, existing.ID)
	}
	job := AsyncJobRecord{
		ID:          "job-" + uuid.NewString()[:8],
		JobType:     jobType,
		ResourceID:  resourceID,
		Status:      "running",
		ProgressPct: 5,
		Stage:       stage,
		Message:     message,
		ResultJSON:  json.RawMessage(`{}`),
		CreatedBy:   createdBy,
		StartedAt:   time.Now(),
		UpdatedAt:   time.Now(),
	}
	_, err := s.store.Pool.Exec(ctx, `
		INSERT INTO async_jobs (id, job_type, resource_id, status, progress_pct, stage, message, result_json, error, created_by, started_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,'',$8,NOW(),NOW())
	`, job.ID, job.JobType, job.ResourceID, job.Status, job.ProgressPct, job.Stage, job.Message, job.CreatedBy)
	if err != nil {
		return AsyncJobRecord{}, false, err
	}
	return job, false, nil
}

func (s *Server) updateAsyncJobProgress(jobID string, pct int, stage, message string) {
	if s == nil || s.store == nil || jobID == "" {
		return
	}
	if pct < 0 {
		pct = 0
	}
	if pct > 99 {
		pct = 99
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _ = s.store.Pool.Exec(ctx, `
		UPDATE async_jobs
		SET progress_pct=$2, stage=$3, message=$4, updated_at=NOW()
		WHERE id=$1 AND status='running'
	`, jobID, pct, stage, message)
}

func (s *Server) finishAsyncJob(jobID string, result any, runErr error) {
	if s == nil || s.store == nil || jobID == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if runErr != nil {
		_, _ = s.store.Pool.Exec(ctx, `
			UPDATE async_jobs
			SET status='failed', stage='failed', error=$2, message=$2, finished_at=NOW(), updated_at=NOW()
			WHERE id=$1
		`, jobID, runErr.Error())
		return
	}
	raw, _ := json.Marshal(result)
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	_, _ = s.store.Pool.Exec(ctx, `
		UPDATE async_jobs
		SET status='completed', progress_pct=100, stage='completed', message='后台任务已完成', result_json=$2::jsonb, finished_at=NOW(), updated_at=NOW()
		WHERE id=$1
	`, jobID, string(raw))
}

// recoverAsyncJob must be deferred directly inside detached background job goroutines so an
// unexpected panic logs a stack trace and marks the async_jobs row failed instead of crashing the server.
func (s *Server) recoverAsyncJob(jobID, label string) {
	if rec := recover(); rec != nil {
		log.Printf("[async-job:%s] recovered panic (job=%s): %v\n%s", label, jobID, rec, string(debug.Stack()))
		s.finishAsyncJob(jobID, nil, fmt.Errorf("后台任务发生内部异常 (%s): %v", label, rec))
	}
}

func (s *Server) getLatestAsyncJob(ctx context.Context, jobType, resourceID string) (AsyncJobRecord, bool) {
	if s == nil || s.store == nil || s.store.Pool == nil {
		return AsyncJobRecord{}, false
	}
	var rec AsyncJobRecord
	err := s.store.Pool.QueryRow(ctx, `
		SELECT id, job_type, resource_id, status, progress_pct, stage, message,
		       COALESCE(result_json, '{}'::jsonb), COALESCE(error, ''), COALESCE(created_by, ''),
		       started_at, finished_at, updated_at
		FROM async_jobs
		WHERE job_type=$1 AND resource_id=$2
		ORDER BY started_at DESC
		LIMIT 1
	`, jobType, resourceID).Scan(
		&rec.ID, &rec.JobType, &rec.ResourceID, &rec.Status, &rec.ProgressPct, &rec.Stage, &rec.Message,
		&rec.ResultJSON, &rec.Error, &rec.CreatedBy, &rec.StartedAt, &rec.FinishedAt, &rec.UpdatedAt,
	)
	if err != nil {
		return AsyncJobRecord{}, false
	}
	return rec, true
}

func (s *Server) handleListAsyncJobs(w http.ResponseWriter, r *http.Request) {
	principal := PrincipalFromContext(r.Context())
	q := r.URL.Query()
	jobType := strings.TrimSpace(q.Get("job_type"))
	resourceID := strings.TrimSpace(q.Get("resource_id"))
	status := strings.TrimSpace(q.Get("status"))

	conds := []string{"1=1"}
	args := []any{}
	add := func(cond string, val any) {
		args = append(args, val)
		conds = append(conds, strings.Replace(cond, "?", fmt.Sprintf("$%d", len(args)), 1))
	}
	if !principal.IsSuperAdmin() {
		add("created_by = ?", principal.UserID)
	}
	if jobType != "" {
		add("job_type = ?", jobType)
	}
	if resourceID != "" {
		add("resource_id = ?", resourceID)
	}
	if status != "" {
		add("status = ?", status)
	}
	resultColumn := "COALESCE(result_json, '{}'::jsonb)"
	orderColumn := "started_at"
	if q.Get("summary") == "1" {
		// Keep the bell lightweight. Only include the two counts shown for a finished graph.
		resultColumn = `CASE WHEN job_type IN ('graph_extract','graph_build') AND status='completed'
			THEN jsonb_build_object('entities_count', result_json->'entities_count',
			                        'relations_count', result_json->'relations_count')
			ELSE '{}'::jsonb END`
		orderColumn = "updated_at"
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, job_type, resource_id, status, progress_pct, stage, message,
		       `+resultColumn+`, COALESCE(error, ''), COALESCE(created_by, ''),
		       started_at, finished_at, updated_at
		FROM async_jobs
		WHERE `+strings.Join(conds, " AND ")+`
		ORDER BY `+orderColumn+` DESC
		LIMIT 30
	`, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]AsyncJobRecord, 0)
	for rows.Next() {
		var rec AsyncJobRecord
		if rows.Scan(
			&rec.ID, &rec.JobType, &rec.ResourceID, &rec.Status, &rec.ProgressPct, &rec.Stage, &rec.Message,
			&rec.ResultJSON, &rec.Error, &rec.CreatedBy, &rec.StartedAt, &rec.FinishedAt, &rec.UpdatedAt,
		) == nil {
			items = append(items, rec)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}
