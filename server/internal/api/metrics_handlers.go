package api

import (
	"bufio"
	"fmt"
	"net"
	"net/http"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// httpMetricsCollector tracks lock-free HTTP request counters & latency for Prometheus scraping.
type httpMetricsCollector struct {
	startedAt           time.Time
	inFlight            atomic.Int64
	requests2xx         atomic.Uint64
	requests4xx         atomic.Uint64
	requests5xx         atomic.Uint64
	requestsOther       atomic.Uint64
	durationMicrosTotal atomic.Uint64
	durationCount       atomic.Uint64
}

func newHTTPMetricsCollector() *httpMetricsCollector {
	return &httpMetricsCollector{startedAt: time.Now()}
}

type statusCapturingWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusCapturingWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusCapturingWriter) Flush() {
	if fl, ok := w.ResponseWriter.(http.Flusher); ok {
		fl.Flush()
	}
}

func (w *statusCapturingWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if hj, ok := w.ResponseWriter.(http.Hijacker); ok {
		return hj.Hijack()
	}
	return nil, nil, fmt.Errorf("hijack not supported")
}

func (w *statusCapturingWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (s *Server) withRequestMetrics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.httpMetrics == nil {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		s.httpMetrics.inFlight.Add(1)
		sw := &statusCapturingWriter{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			s.httpMetrics.inFlight.Add(-1)
			elapsedUs := uint64(time.Since(start).Microseconds())
			s.httpMetrics.durationMicrosTotal.Add(elapsedUs)
			s.httpMetrics.durationCount.Add(1)
			switch {
			case sw.status >= 200 && sw.status < 300:
				s.httpMetrics.requests2xx.Add(1)
			case sw.status >= 400 && sw.status < 500:
				s.httpMetrics.requests4xx.Add(1)
			case sw.status >= 500:
				s.httpMetrics.requests5xx.Add(1)
			default:
				s.httpMetrics.requestsOther.Add(1)
			}
		}()
		next.ServeHTTP(sw, r)
	})
}

// handlePrometheusMetrics emits zero-dependency Prometheus 0.0.4 text exposition metrics
// covering Go runtime, PG17 pgxpool, HTTP traffic, active Agent runs, Tri-IM bridges, and enterprise entities.
func (s *Server) handlePrometheusMetrics(w http.ResponseWriter, r *http.Request) {
	var b strings.Builder
	b.Grow(4096)

	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)

	uptimeSec := 0.0
	if s.httpMetrics != nil {
		uptimeSec = time.Since(s.httpMetrics.startedAt).Seconds()
	}

	b.WriteString("# HELP corpdock_build_info Static build metadata for CorpDock server.\n")
	b.WriteString("# TYPE corpdock_build_info gauge\n")
	fmt.Fprintf(&b, "corpdock_build_info{version=%q,go_version=%q} 1\n", "0.1.213", runtime.Version())

	b.WriteString("# HELP corpdock_uptime_seconds Server uptime in seconds.\n")
	b.WriteString("# TYPE corpdock_uptime_seconds gauge\n")
	fmt.Fprintf(&b, "corpdock_uptime_seconds %.3f\n", uptimeSec)

	// Go runtime telemetry
	b.WriteString("# HELP corpdock_go_goroutines Current number of active goroutines.\n")
	b.WriteString("# TYPE corpdock_go_goroutines gauge\n")
	fmt.Fprintf(&b, "corpdock_go_goroutines %d\n", runtime.NumGoroutine())

	b.WriteString("# HELP corpdock_go_mem_alloc_bytes Bytes of allocated heap objects.\n")
	b.WriteString("# TYPE corpdock_go_mem_alloc_bytes gauge\n")
	fmt.Fprintf(&b, "corpdock_go_mem_alloc_bytes %d\n", ms.Alloc)

	b.WriteString("# HELP corpdock_go_mem_sys_bytes Total bytes of memory obtained from the OS.\n")
	b.WriteString("# TYPE corpdock_go_mem_sys_bytes gauge\n")
	fmt.Fprintf(&b, "corpdock_go_mem_sys_bytes %d\n", ms.Sys)

	b.WriteString("# HELP corpdock_go_gc_cycles_total Total completed GC cycles.\n")
	b.WriteString("# TYPE corpdock_go_gc_cycles_total counter\n")
	fmt.Fprintf(&b, "corpdock_go_gc_cycles_total %d\n", ms.NumGC)

	// HTTP traffic counters
	if s.httpMetrics != nil {
		b.WriteString("# HELP corpdock_http_in_flight_requests Currently active HTTP requests.\n")
		b.WriteString("# TYPE corpdock_http_in_flight_requests gauge\n")
		fmt.Fprintf(&b, "corpdock_http_in_flight_requests %d\n", s.httpMetrics.inFlight.Load())

		b.WriteString("# HELP corpdock_http_requests_total Total HTTP requests grouped by status class.\n")
		b.WriteString("# TYPE corpdock_http_requests_total counter\n")
		fmt.Fprintf(&b, "corpdock_http_requests_total{status_class=\"2xx\"} %d\n", s.httpMetrics.requests2xx.Load())
		fmt.Fprintf(&b, "corpdock_http_requests_total{status_class=\"4xx\"} %d\n", s.httpMetrics.requests4xx.Load())
		fmt.Fprintf(&b, "corpdock_http_requests_total{status_class=\"5xx\"} %d\n", s.httpMetrics.requests5xx.Load())
		fmt.Fprintf(&b, "corpdock_http_requests_total{status_class=\"other\"} %d\n", s.httpMetrics.requestsOther.Load())

		b.WriteString("# HELP corpdock_http_request_duration_seconds Total HTTP request latency summary.\n")
		b.WriteString("# TYPE corpdock_http_request_duration_seconds summary\n")
		fmt.Fprintf(&b, "corpdock_http_request_duration_seconds_sum %.6f\n", float64(s.httpMetrics.durationMicrosTotal.Load())/1e6)
		fmt.Fprintf(&b, "corpdock_http_request_duration_seconds_count %d\n", s.httpMetrics.durationCount.Load())
	}

	// Active Agent runs
	activeRuns := 0
	if s.runHub != nil {
		activeRuns = s.runHub.ActiveCount()
	}
	b.WriteString("# HELP corpdock_active_agent_runs Currently streaming background Agent executions.\n")
	b.WriteString("# TYPE corpdock_active_agent_runs gauge\n")
	fmt.Fprintf(&b, "corpdock_active_agent_runs %d\n", activeRuns)

	// Upstream LLM retry resilience counters
	retryStats := drivers.SnapshotLLMRetryStats()
	b.WriteString("# HELP corpdock_llm_retries_total Upstream LLM transient backoff retry counters.\n")
	b.WriteString("# TYPE corpdock_llm_retries_total counter\n")
	fmt.Fprintf(&b, "corpdock_llm_retries_total{outcome=\"attempted\"} %d\n", retryStats.RetriesTotal)
	fmt.Fprintf(&b, "corpdock_llm_retries_total{outcome=\"succeeded\"} %d\n", retryStats.SucceededTotal)
	fmt.Fprintf(&b, "corpdock_llm_retries_total{outcome=\"exhausted\"} %d\n", retryStats.ExhaustedTotal)

	// Query Embedding TTL + Singleflight cache counters
	embStats := drivers.SnapshotQueryEmbeddingCacheStats()
	b.WriteString("# HELP corpdock_embed_cache_events_total Query embedding TTL cache and singleflight coalescing counters.\n")
	b.WriteString("# TYPE corpdock_embed_cache_events_total counter\n")
	fmt.Fprintf(&b, "corpdock_embed_cache_events_total{outcome=\"hit\"} %d\n", embStats.Hits)
	fmt.Fprintf(&b, "corpdock_embed_cache_events_total{outcome=\"coalesced\"} %d\n", embStats.Coalesced)
	fmt.Fprintf(&b, "corpdock_embed_cache_events_total{outcome=\"miss\"} %d\n", embStats.Misses)
	b.WriteString("# HELP corpdock_embed_cache_entries Current number of cached query embedding vectors.\n")
	b.WriteString("# TYPE corpdock_embed_cache_entries gauge\n")
	fmt.Fprintf(&b, "corpdock_embed_cache_entries %d\n", embStats.Entries)

	// Tri-IM runtime counters
	if s.imManager != nil {
		b.WriteString("# HELP corpdock_im_events_total Tri-IM bridge runtime event counters by platform and kind.\n")
		b.WriteString("# TYPE corpdock_im_events_total counter\n")
		for _, plat := range []string{"feishu", "dingtalk", "wecom"} {
			snap := s.imManager.Snapshot(plat)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"inbound\"} %d\n", plat, snap.InboundMessages)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"outbound\"} %d\n", plat, snap.OutboundMessages)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"outbound_failed\"} %d\n", plat, snap.OutboundFailed)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"blocked\"} %d\n", plat, snap.BlockedMessages)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"dedup_dropped\"} %d\n", plat, snap.DedupDropped)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"signature_rejected\"} %d\n", plat, snap.SignatureRejected)
			fmt.Fprintf(&b, "corpdock_im_events_total{platform=%q,kind=\"card_callbacks\"} %d\n", plat, snap.CardCallbacks)
		}
	}
	if s.longConn != nil {
		b.WriteString("# HELP corpdock_im_longconn_connected Whether zero-public-IP IM long-connection is connected (1) or not (0).\n")
		b.WriteString("# TYPE corpdock_im_longconn_connected gauge\n")
		b.WriteString("# HELP corpdock_im_longconn_reconnects_total Total outbound IM long-connection reconnect attempts.\n")
		b.WriteString("# TYPE corpdock_im_longconn_reconnects_total counter\n")
		for _, lc := range s.longConn.SnapshotAll() {
			connVal := 0
			if lc.State == drivers.LongConnConnected {
				connVal = 1
			}
			fmt.Fprintf(&b, "corpdock_im_longconn_connected{platform=%q,protocol=%q} %d\n", lc.Platform, lc.Protocol, connVal)
			fmt.Fprintf(&b, "corpdock_im_longconn_reconnects_total{platform=%q,protocol=%q} %d\n", lc.Platform, lc.Protocol, lc.ReconnectCount)
		}
	}

	// PG17 connection pool & business entity gauges
	if s.store != nil && s.store.Pool != nil {
		st := s.store.Pool.Stat()
		b.WriteString("# HELP corpdock_db_pool_conns PostgreSQL 17 pgxpool connection counts by state.\n")
		b.WriteString("# TYPE corpdock_db_pool_conns gauge\n")
		fmt.Fprintf(&b, "corpdock_db_pool_conns{state=\"acquired\"} %d\n", st.AcquiredConns())
		fmt.Fprintf(&b, "corpdock_db_pool_conns{state=\"idle\"} %d\n", st.IdleConns())
		fmt.Fprintf(&b, "corpdock_db_pool_conns{state=\"total\"} %d\n", st.TotalConns())
		fmt.Fprintf(&b, "corpdock_db_pool_conns{state=\"max\"} %d\n", st.MaxConns())

		var sessCnt, docCnt, chunkCnt, wikiCnt, apiKeyCnt, pendingAppr, evalCnt int64
		var walletBal float64
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT
				(SELECT COUNT(*) FROM sessions),
				(SELECT COUNT(*) FROM kb_documents),
				(SELECT COUNT(*) FROM kb_chunks),
				(SELECT COUNT(*) FROM wiki_pages),
				(SELECT COUNT(*) FROM api_keys WHERE revoked = FALSE),
				(SELECT COUNT(*) FROM approval_requests WHERE status='pending'),
				(SELECT COUNT(*) FROM eval_suites),
				COALESCE((SELECT balance_credits FROM enterprise_wallets LIMIT 1), 0)
		`).Scan(&sessCnt, &docCnt, &chunkCnt, &wikiCnt, &apiKeyCnt, &pendingAppr, &evalCnt, &walletBal)

		b.WriteString("# HELP corpdock_entities_total Live enterprise entity counts stored in PostgreSQL 17.\n")
		b.WriteString("# TYPE corpdock_entities_total gauge\n")
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"sessions\"} %d\n", sessCnt)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"kb_documents\"} %d\n", docCnt)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"kb_chunks\"} %d\n", chunkCnt)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"wiki_pages\"} %d\n", wikiCnt)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"api_keys_active\"} %d\n", apiKeyCnt)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"approvals_pending\"} %d\n", pendingAppr)
		fmt.Fprintf(&b, "corpdock_entities_total{type=\"eval_suites\"} %d\n", evalCnt)

		b.WriteString("# HELP corpdock_wallet_balance_credits Current enterprise master wallet credit balance.\n")
		b.WriteString("# TYPE corpdock_wallet_balance_credits gauge\n")
		fmt.Fprintf(&b, "corpdock_wallet_balance_credits %.4f\n", walletBal)
	}

	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}

// handleSystemTelemetry exposes structured real-time runtime, HTTP, cache, DB pool, and 7-day AI latency telemetry
// for the built-in zero-Grafana Enterprise Observability Dashboard (dept_admin+).
func (s *Server) handleSystemTelemetry(w http.ResponseWriter, r *http.Request) {
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)

	uptimeSec := 0.0
	var inFlight int64
	var req2xx, req4xx, req5xx, reqOther, durUs, durCnt uint64
	if s.httpMetrics != nil {
		uptimeSec = time.Since(s.httpMetrics.startedAt).Seconds()
		inFlight = s.httpMetrics.inFlight.Load()
		req2xx = s.httpMetrics.requests2xx.Load()
		req4xx = s.httpMetrics.requests4xx.Load()
		req5xx = s.httpMetrics.requests5xx.Load()
		reqOther = s.httpMetrics.requestsOther.Load()
		durUs = s.httpMetrics.durationMicrosTotal.Load()
		durCnt = s.httpMetrics.durationCount.Load()
	}
	totalReq := req2xx + req4xx + req5xx + reqOther
	avgLatMs := 0.0
	if durCnt > 0 {
		avgLatMs = (float64(durUs) / float64(durCnt)) / 1000.0
	}
	errRatePct := 0.0
	if totalReq > 0 {
		errRatePct = (float64(req5xx) / float64(totalReq)) * 100.0
	}

	activeRuns := 0
	if s.runHub != nil {
		activeRuns = s.runHub.ActiveCount()
	}
	retryStats := drivers.SnapshotLLMRetryStats()
	embStats := drivers.SnapshotQueryEmbeddingCacheStats()
	embTotal := embStats.Hits + embStats.Coalesced + embStats.Misses
	embHitPct := 0.0
	if embTotal > 0 {
		embHitPct = (float64(embStats.Hits+embStats.Coalesced) / float64(embTotal)) * 100.0
	}

	dbPool := map[string]any{"acquired": 0, "idle": 0, "total": 0, "max": 0}
	dailyTraces := make([]map[string]any, 0)
	if s.store != nil && s.store.Pool != nil {
		st := s.store.Pool.Stat()
		dbPool = map[string]any{
			"acquired": st.AcquiredConns(),
			"idle":     st.IdleConns(),
			"total":    st.TotalConns(),
			"max":      st.MaxConns(),
		}
		rows, err := s.store.Pool.Query(r.Context(), `
			SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'MM-DD') AS day_label,
			       COUNT(*) AS queries,
			       ROUND(COALESCE(AVG(latency_ms), 0))::INT AS avg_ms,
			       ROUND(COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms), 0))::INT AS p95_ms,
			       COALESCE(SUM(total_tokens), 0)::BIGINT AS tokens
			FROM traces
			WHERE created_at >= NOW() - INTERVAL '7 days'
			GROUP BY DATE_TRUNC('day', created_at)
			ORDER BY DATE_TRUNC('day', created_at) ASC
		`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var day string
				var qCnt, avgMs, p95Ms int
				var toks int64
				if rows.Scan(&day, &qCnt, &avgMs, &p95Ms, &toks) == nil {
					dailyTraces = append(dailyTraces, map[string]any{
						"date":           day,
						"queries":        qCnt,
						"avg_latency_ms": avgMs,
						"p95_latency_ms": p95Ms,
						"tokens":         toks,
					})
				}
			}
		}
	}

	lastGCPauseMs := 0.0
	if ms.NumGC > 0 {
		lastGCPauseMs = float64(ms.PauseNs[(ms.NumGC+255)%256]) / 1e6
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"runtime": map[string]any{
			"go_version":       runtime.Version(),
			"uptime_seconds":   int64(uptimeSec),
			"goroutines":       runtime.NumGoroutine(),
			"heap_alloc_mb":    float64(ms.Alloc) / (1024 * 1024),
			"sys_mb":           float64(ms.Sys) / (1024 * 1024),
			"gc_cycles":        ms.NumGC,
			"last_gc_pause_ms": lastGCPauseMs,
		},
		"http": map[string]any{
			"in_flight":      inFlight,
			"requests_2xx":   req2xx,
			"requests_4xx":   req4xx,
			"requests_5xx":   req5xx,
			"total_requests": totalReq,
			"avg_latency_ms": avgLatMs,
			"error_rate_pct": errRatePct,
		},
		"agent_runs": map[string]any{
			"active_runs": activeRuns,
		},
		"llm_retries": map[string]any{
			"attempted": retryStats.RetriesTotal,
			"succeeded": retryStats.SucceededTotal,
			"exhausted": retryStats.ExhaustedTotal,
		},
		"embed_cache": map[string]any{
			"hits":         embStats.Hits,
			"coalesced":    embStats.Coalesced,
			"misses":       embStats.Misses,
			"entries":      embStats.Entries,
			"hit_rate_pct": embHitPct,
		},
		"db_pool":      dbPool,
		"daily_traces": dailyTraces,
		"sampled_at":   time.Now().Format(time.RFC3339),
	})
}
