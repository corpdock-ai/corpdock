package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

var sensitiveSnapshotKeyFragments = []string{
	"secret",
	"password",
	"passwd",
	"token",
	"api_key",
	"apikey",
	"access_key",
	"private_key",
	"webhook",
	"credential",
	"dsn",
	"authorization",
	"cookie",
	"cipher",
	"enc",
}

func isSensitiveSnapshotKey(key string) bool {
	k := strings.ToLower(strings.TrimSpace(key))
	for _, frag := range sensitiveSnapshotKeyFragments {
		if strings.Contains(k, frag) {
			return true
		}
	}
	return false
}

// sanitizeSnapshotValue recursively strips or redacts any secret-bearing keys
// from system_settings JSON payloads so exported config snapshots never leak credentials.
func sanitizeSnapshotValue(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			if isSensitiveSnapshotKey(k) {
				if s, ok := val.(string); ok && strings.TrimSpace(s) == "" {
					out[k] = ""
				} else {
					out[k] = "[REDACTED]"
				}
				continue
			}
			out[k] = sanitizeSnapshotValue(val)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = sanitizeSnapshotValue(item)
		}
		return out
	default:
		return v
	}
}

// handleExportConfigSnapshot returns a zero-secret JSON snapshot of the enterprise workspace
// configuration (departments, agents, KBs, skills, non-secret channel status, sanitized system_settings).
func (s *Server) handleExportConfigSnapshot(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "导出企业配置快照仅限企业超级管理员执行"})
		return
	}
	ctx := r.Context()

	// 1. Summary counts
	var activeUsers, disabledUsers, skillsCount, connectorsCount, automationsCount int
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FILTER (WHERE status='active'), COUNT(*) FILTER (WHERE status='disabled') FROM users`).Scan(&activeUsers, &disabledUsers)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM skills WHERE enabled=TRUE`).Scan(&skillsCount)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM connectors WHERE enabled=TRUE`).Scan(&connectorsCount)
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM automation_tasks WHERE enabled=TRUE`).Scan(&automationsCount)

	// 2. Departments
	departments := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(ctx, `SELECT id, name, COALESCE(parent_id,'') FROM departments ORDER BY created_at ASC`); err == nil {
		for rows.Next() {
			var id, name, parentID string
			if rows.Scan(&id, &name, &parentID) == nil {
				departments = append(departments, map[string]any{
					"id": id, "name": name, "parent_id": parentID,
				})
			}
		}
		rows.Close()
	}

	// 3. Agents metadata (zero secret, including Round 3 runtime/HITL/context guardrails)
	agents := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(ctx, `
		SELECT id, slug, name, COALESCE(version,'v1.0.0'), enabled, sandbox_enabled,
		       COALESCE(network_policy,'restricted'), COALESCE(publish_scope,'company'),
		       COALESCE(rerank_mode,'auto'), rag_top_k, max_iterations,
		       COALESCE(approval_policy,'auto_safe'), COALESCE(compaction_threshold_pct,75),
		       COALESCE(enable_loop_guard,TRUE), COALESCE(max_output_tokens,4096)
		FROM agents ORDER BY created_at ASC
	`); err == nil {
		for rows.Next() {
			var id, slug, name, version, netPol, scope, rerank, apprPol string
			var enabled, sandbox, loopGuard bool
			var topK, maxIter, compactPct, maxOut int
			if rows.Scan(&id, &slug, &name, &version, &enabled, &sandbox, &netPol, &scope, &rerank, &topK, &maxIter, &apprPol, &compactPct, &loopGuard, &maxOut) == nil {
				agents = append(agents, map[string]any{
					"id": id, "slug": slug, "name": name, "version": version,
					"enabled": enabled, "sandbox_enabled": sandbox,
					"network_policy": netPol, "publish_scope": scope,
					"rerank_mode": rerank, "rag_top_k": topK, "max_iterations": maxIter,
					"approval_policy": apprPol, "compaction_threshold_pct": compactPct,
					"enable_loop_guard": loopGuard, "max_output_tokens": maxOut,
				})
			}
		}
		rows.Close()
	}

	// 4. Knowledge Bases metadata
	kbs := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(ctx, `
		SELECT id, name, COALESCE(kb_type,'document'), COALESCE(retrieval_mode,'hybrid'),
		       chunk_size, chunk_overlap, rerank_enabled, mmr_enabled, graph_enabled
		FROM knowledge_bases ORDER BY created_at ASC
	`); err == nil {
		for rows.Next() {
			var id, name, kbType, mode string
			var chunkSize, chunkOverlap int
			var rerank, mmr, graph bool
			if rows.Scan(&id, &name, &kbType, &mode, &chunkSize, &chunkOverlap, &rerank, &mmr, &graph) == nil {
				kbs = append(kbs, map[string]any{
					"id": id, "name": name, "kb_type": kbType, "retrieval_mode": mode,
					"chunk_size": chunkSize, "chunk_overlap": chunkOverlap,
					"rerank_enabled": rerank, "mmr_enabled": mmr, "graph_enabled": graph,
				})
			}
		}
		rows.Close()
	}

	// 5. Tri-IM Channels non-secret status
	channels := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(ctx, `
		SELECT platform, name, mode, enabled, COALESCE(status,''),
		       (COALESCE(app_id,'') <> ''), (COALESCE(encrypted_secret,'') <> ''),
		       COALESCE(default_agent_id,'')
		FROM channel_configs ORDER BY platform ASC
	`); err == nil {
		for rows.Next() {
			var platform, name, mode, status, defAgent string
			var enabled, hasAppID, hasSecret bool
			if rows.Scan(&platform, &name, &mode, &enabled, &status, &hasAppID, &hasSecret, &defAgent) == nil {
				channels = append(channels, map[string]any{
					"platform": platform, "name": name, "mode": mode, "enabled": enabled,
					"status": status, "has_app_id": hasAppID, "has_secret": hasSecret,
					"default_agent_id": defAgent,
				})
			}
		}
		rows.Close()
	}

	// 6. Sanitized system_settings (all credentials/secrets redacted recursively)
	settings := make(map[string]any)
	if rows, err := s.store.Pool.Query(ctx, `SELECT key, value FROM system_settings ORDER BY key ASC`); err == nil {
		for rows.Next() {
			var k string
			var raw []byte
			if rows.Scan(&k, &raw) == nil {
				var parsed any
				if json.Unmarshal(raw, &parsed) == nil {
					settings[k] = sanitizeSnapshotValue(parsed)
				}
			}
		}
		rows.Close()
	}

	var hitlSkillsCount int
	_ = s.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM skills WHERE enabled=TRUE AND require_approval=TRUE`).Scan(&hitlSkillsCount)

	snapshot := map[string]any{
		"schema_version": "corpdock.config-snapshot.v1",
		"app_version":    "0.1.211",
		"zero_secret":    true,
		"exported_at":    time.Now().UTC().Format(time.RFC3339),
		"exported_by":    p.DisplayName,
		"summary": map[string]any{
			"departments":        len(departments),
			"active_users":       activeUsers,
			"disabled_users":     disabledUsers,
			"agents":             len(agents),
			"knowledge_bases":    len(kbs),
			"enabled_skills":     skillsCount,
			"hitl_skills":        hitlSkillsCount,
			"enabled_connectors": connectorsCount,
			"enabled_tasks":      automationsCount,
		},
		"departments":     departments,
		"agents":          agents,
		"knowledge_bases": kbs,
		"channels":        channels,
		"system_settings": settings,
	}

	s.audit(ctx, r, "export_config_snapshot", "system", "workspace", map[string]any{
		"departments": len(departments), "agents": len(agents), "kbs": len(kbs),
	})

	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-config-snapshot-%s.json\"", time.Now().Format("20060102")))
	}
	writeJSON(w, http.StatusOK, snapshot)
}
