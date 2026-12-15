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

// handleAutomationHealth returns scheduler operational health across all automation tasks
// and 7-day execution history (success rate, avg latency, failing task count).
func (s *Server) handleAutomationHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var totalTasks, enabledTasks, pausedTasks, failedTasks int
	var runs7d, success7d, failed7d int
	var avgDur7d float64

	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE enabled = TRUE),
			       COUNT(*) FILTER (WHERE enabled = FALSE),
			       COUNT(*) FILTER (WHERE enabled = TRUE AND last_status = 'failed')
			FROM automation_tasks
		`).Scan(&totalTasks, &enabledTasks, &pausedTasks, &failedTasks)

		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE status = 'success'),
			       COUNT(*) FILTER (WHERE status = 'failed'),
			       COALESCE(AVG(duration_ms), 0)
			FROM automation_runs
			WHERE created_at >= NOW() - INTERVAL '7 days'
		`).Scan(&runs7d, &success7d, &failed7d, &avgDur7d)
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
