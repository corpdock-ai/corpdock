package api

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

type connectorSweepResult struct {
	ID        string `json:"id"`
	Slug      string `json:"slug"`
	Name      string `json:"name"`
	Endpoint  string `json:"endpoint_url"`
	OK        bool   `json:"ok"`
	ToolCount int    `json:"tool_count"`
	LatencyMs int64  `json:"latency_ms"`
	Error     string `json:"error,omitempty"`
}

func summarizeConnectorSweep(items []connectorSweepResult) (healthy int, degraded int, avgLatencyMs int64) {
	var totalMs int64
	for _, it := range items {
		if it.OK {
			healthy++
		} else {
			degraded++
		}
		totalMs += it.LatencyMs
	}
	if len(items) > 0 {
		avgLatencyMs = totalMs / int64(len(items))
	}
	return
}

// handleConnectorHealthSweep concurrently probes all enabled MCP connectors with SSRF validation
// and a bounded 4s timeout per connector, updating last_status/last_synced_at in PG17.
func (s *Server) handleConnectorHealthSweep(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可执行连接器集群巡检"})
		return
	}

	type connRow struct {
		id, slug, name, endpoint, credID string
	}
	targets := make([]connRow, 0)
	if s.store != nil && s.store.Pool != nil {
		rows, err := s.store.Pool.Query(ctx, `
			SELECT id, slug, name, COALESCE(endpoint_url,''), COALESCE(credential_id,'')
			FROM connectors
			WHERE enabled = TRUE
			ORDER BY created_at ASC
			LIMIT 50
		`)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		for rows.Next() {
			var c connRow
			if rows.Scan(&c.id, &c.slug, &c.name, &c.endpoint, &c.credID) == nil {
				targets = append(targets, c)
			}
		}
		rows.Close()
	}

	results := make([]connectorSweepResult, len(targets))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup

	for i, c := range targets {
		wg.Add(1)
		go func(idx int, item connRow) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			res := connectorSweepResult{
				ID:       item.id,
				Slug:     item.slug,
				Name:     item.name,
				Endpoint: item.endpoint,
			}
			ep := strings.TrimSpace(item.endpoint)
			if ep == "" {
				res.Error = "未配置 MCP 端点 URL"
				results[idx] = res
				return
			}
			if err := security.ValidateServiceEndpointURL(ep); err != nil {
				res.Error = "SSRF 策略拦截：" + err.Error()
				results[idx] = res
				return
			}

			token := ""
			if strings.TrimSpace(item.credID) != "" && s.store != nil && s.vault != nil {
				var encCred string
				if s.store.Pool.QueryRow(ctx, `SELECT COALESCE(encrypted_payload,'') FROM credentials WHERE id=$1`, strings.TrimSpace(item.credID)).Scan(&encCred) == nil && encCred != "" {
					token, _ = s.vault.Decrypt(encCred)
				}
			}

			probeCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			defer cancel()
			start := time.Now()
			client := drivers.NewMCPClient(ep, token)
			client.HTTP.Timeout = 4 * time.Second
			_, initErr := client.Initialize(probeCtx)
			tools, listErr := client.ListTools(probeCtx)
			res.LatencyMs = time.Since(start).Milliseconds()

			if listErr != nil {
				if initErr != nil {
					res.Error = initErr.Error()
				} else {
					res.Error = listErr.Error()
				}
				if s.store != nil && s.store.Pool != nil {
					_, _ = s.store.Pool.Exec(ctx, `UPDATE connectors SET last_status='error', last_error=$2, last_synced_at=NOW() WHERE id=$1`, item.id, res.Error)
				}
			} else {
				res.OK = true
				res.ToolCount = len(tools)
				if s.store != nil && s.store.Pool != nil {
					_, _ = s.store.Pool.Exec(ctx, `UPDATE connectors SET last_status='connected', last_error='', last_synced_at=NOW() WHERE id=$1`, item.id)
				}
			}
			results[idx] = res
		}(i, c)
	}
	wg.Wait()

	sort.SliceStable(results, func(i, j int) bool {
		if results[i].OK != results[j].OK {
			return !results[i].OK // Show degraded connectors first for faster triage
		}
		return results[i].Name < results[j].Name
	})

	healthy, degraded, avgMs := summarizeConnectorSweep(results)
	s.audit(ctx, r, "connector_fleet_health_sweep", "connector", "fleet", map[string]any{
		"total_checked": len(results), "healthy": healthy, "degraded": degraded,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"total_checked":  len(results),
		"healthy_count":  healthy,
		"degraded_count": degraded,
		"avg_latency_ms": avgMs,
		"swept_at":       time.Now().UTC().Format(time.RFC3339),
		"items":          results,
	})
}
