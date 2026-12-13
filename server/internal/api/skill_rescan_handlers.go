package api

import (
	"net/http"
	"time"
)

type skillRescanItem struct {
	ID           string `json:"id"`
	Slug         string `json:"slug"`
	Name         string `json:"name"`
	Source       string `json:"source"`
	Status       string `json:"scan_status"`
	RiskLevel    string `json:"risk_level"`
	HighFindings int    `json:"high_findings"`
}

func summarizeSkillRescan(items []skillRescanItem) (passed, exempt, blocked, highFindings int) {
	for _, it := range items {
		highFindings += it.HighFindings
		switch it.Status {
		case "blocked":
			blocked++
		case "builtin_exempt":
			exempt++
		default:
			passed++
		}
	}
	return
}

// handleRescanAllSkills re-runs static security scanning across every registered skill
// in the enterprise registry and persists refreshed scan status/risk reports to PG17.
func (s *Server) handleRescanAllSkills(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "全量技能安全复扫仅限企业超级管理员执行"})
		return
	}

	type rowRec struct{ id, slug, name, source string }
	list := make([]rowRec, 0)
	if s.store != nil && s.store.Pool != nil {
		rows, err := s.store.Pool.Query(ctx, `
			SELECT id, slug, name, COALESCE(source,'custom')
			FROM skills
			ORDER BY created_at ASC
			LIMIT 200
		`)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		for rows.Next() {
			var it rowRec
			if rows.Scan(&it.id, &it.slug, &it.name, &it.source) == nil {
				list = append(list, it)
			}
		}
		rows.Close()
	}

	results := make([]skillRescanItem, 0, len(list))
	for _, it := range list {
		rep := s.runAndPersistSkillScan(ctx, it.id, it.source)
		status := rep.Status
		if it.source == "builtin" {
			status = "builtin_exempt"
		}
		results = append(results, skillRescanItem{
			ID:           it.id,
			Slug:         it.slug,
			Name:         it.name,
			Source:       it.source,
			Status:       status,
			RiskLevel:    rep.RiskLevel,
			HighFindings: rep.HighCount,
		})
	}

	passed, exempt, blocked, highTotal := summarizeSkillRescan(results)
	s.audit(ctx, r, "rescan_all_skills", "skill", "registry", map[string]any{
		"total_scanned": len(results),
		"passed":        passed,
		"exempt":        exempt,
		"blocked":       blocked,
		"high_findings": highTotal,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"total_scanned":        len(results),
		"passed_count":         passed,
		"builtin_exempt_count": exempt,
		"blocked_count":        blocked,
		"high_findings_total":  highTotal,
		"scanned_at":           time.Now().UTC().Format(time.RFC3339),
		"items":                results,
	})
}
