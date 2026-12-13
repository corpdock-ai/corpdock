package api

import (
	"net/http"
	"time"
)

func computeRetentionSpanDays(oldest *time.Time, now time.Time) int {
	if oldest == nil || oldest.IsZero() {
		return 0
	}
	diff := now.Sub(*oldest)
	if diff <= 0 {
		return 1
	}
	days := int(diff.Hours()/24) + 1
	if days < 1 {
		return 1
	}
	return days
}

// handleAuditRetentionSummary provides enterprise compliance officers with audit log
// retention span, total volume, 30-day activity, and top active actors.
func (s *Server) handleAuditRetentionSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可查看审计留存摘要"})
		return
	}

	var totalLogs, logs30d, distinctActions, distinctActors int
	var oldest *time.Time
	topActors := make([]map[string]any, 0)

	if s.store != nil && s.store.Pool != nil {
		_ = s.store.Pool.QueryRow(ctx, `
			SELECT COUNT(*),
			       COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days'),
			       COUNT(DISTINCT action),
			       COUNT(DISTINCT actor_user_id),
			       MIN(created_at)
			FROM audit_logs
		`).Scan(&totalLogs, &logs30d, &distinctActions, &distinctActors, &oldest)

		if rows, err := s.store.Pool.Query(ctx, `
			SELECT COALESCE(NULLIF(actor_name,''), actor_user_id), COUNT(*) AS cnt
			FROM audit_logs
			WHERE created_at >= NOW() - INTERVAL '30 days'
			GROUP BY 1
			ORDER BY cnt DESC
			LIMIT 3
		`); err == nil {
			for rows.Next() {
				var name string
				var cnt int
				if rows.Scan(&name, &cnt) == nil {
					topActors = append(topActors, map[string]any{"actor": name, "count": cnt})
				}
			}
			rows.Close()
		}
	}

	now := time.Now()
	resp := map[string]any{
		"total_logs":       totalLogs,
		"logs_30d":         logs30d,
		"distinct_actions": distinctActions,
		"distinct_actors":  distinctActors,
		"retention_days":   computeRetentionSpanDays(oldest, now),
		"top_actors":       topActors,
	}
	if oldest != nil {
		resp["oldest_at"] = oldest.UTC().Format(time.RFC3339)
	}
	writeJSON(w, http.StatusOK, resp)
}
