package api

import (
	"net/http"
)

func classifySchedulerStatus(failed7d, total7d, failedTasks int) string {
	if failedTasks > 0 || (total7d > 0 && float64(failed7d)/float64(total7d) > 0.25) {
		return "degraded"
	}
	return "healthy"
}

// handleAutomationHealth summarizes only tasks the current manager can see.
func (s *Server) handleAutomationHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var totalTasks, enabledTasks, pausedTasks, failedTasks int
	var runs7d, success7d, failed7d int
	var avgDur7d float64

	p := PrincipalFromContext(ctx)
	if p.IsDeptOrSuperAdmin() && s.store != nil && s.store.Pool != nil {
		err := s.store.Pool.QueryRow(ctx, `
			WITH visible AS (
				SELECT t.id,t.enabled,t.last_status,t.schedule_error
				FROM automation_tasks t LEFT JOIN agents a ON a.id=t.agent_id WHERE `+automationScopeSQL+`
			), counts AS (
				SELECT count(*) AS total,count(*) FILTER(WHERE enabled) AS enabled,
				       count(*) FILTER(WHERE NOT enabled) AS paused,
				       count(*) FILTER(WHERE enabled AND (last_status IN ('failed','timeout') OR schedule_error<>'')) AS failed
				FROM visible
			), recent AS (
				SELECT count(*) AS total,count(*) FILTER(WHERE r.status='success') AS successes,
				       count(*) FILTER(WHERE r.status IN ('failed','timeout')) AS failures,
				       COALESCE(avg(r.duration_ms) FILTER(WHERE r.finished_at IS NOT NULL),0) AS average
				FROM automation_runs r JOIN visible v ON v.id=r.automation_id
				WHERE r.created_at>=NOW()-INTERVAL '7 days'
			)
			SELECT c.total,c.enabled,c.paused,c.failed,r.total,r.successes,r.failures,r.average FROM counts c CROSS JOIN recent r
		`, automationScopeArgs(p)...).Scan(&totalTasks, &enabledTasks, &pausedTasks, &failedTasks, &runs7d, &success7d, &failed7d, &avgDur7d)
		if err != nil {
			writeAutomationError(w, err)
			return
		}
	}

	completed7d := success7d + failed7d
	writeJSON(w, http.StatusOK, map[string]any{
		"scheduler_status":    classifySchedulerStatus(failed7d, completed7d, failedTasks),
		"total_tasks":         totalTasks,
		"enabled_tasks":       enabledTasks,
		"paused_tasks":        pausedTasks,
		"failed_tasks":        failedTasks,
		"runs_7d":             runs7d,
		"completed_runs_7d":   completed7d,
		"success_runs_7d":     success7d,
		"failed_runs_7d":      failed7d,
		"success_rate_7d_pct": computePercent(success7d, completed7d),
		"avg_duration_ms_7d":  int(avgDur7d + 0.5),
	})
}
