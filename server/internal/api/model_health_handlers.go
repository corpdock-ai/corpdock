package api

import (
	"encoding/json"
	"net/http"
	"strings"
)

type modelPoolReadiness struct {
	ChatEnabled       int  `json:"chat_enabled"`
	EmbeddingEnabled  int  `json:"embedding_enabled"`
	VisionEnabled     int  `json:"vision_enabled"`
	RerankEnabled     int  `json:"rerank_enabled"`
	HasFailoverBackup bool `json:"has_failover_backup"`
	ReadinessScore    int  `json:"readiness_score"`
}

func isChatModelType(mtype string) bool {
	switch strings.ToLower(strings.TrimSpace(mtype)) {
	case "", "chat", "llm", "reasoning", "text":
		return true
	default:
		return false
	}
}

func evaluateModelPoolReadiness(chatCount, embedCount, vlmCount, rerankCount int) modelPoolReadiness {
	score := 0
	if chatCount >= 1 {
		score += 40
	}
	if chatCount >= 2 {
		score += 15
	}
	if embedCount >= 1 {
		score += 25
	}
	if vlmCount >= 1 {
		score += 10
	}
	if rerankCount >= 1 {
		score += 10
	}
	return modelPoolReadiness{
		ChatEnabled:       chatCount,
		EmbeddingEnabled:  embedCount,
		VisionEnabled:     vlmCount,
		RerankEnabled:     rerankCount,
		HasFailoverBackup: chatCount >= 2,
		ReadinessScore:    score,
	}
}

// handleModelHealthSummary aggregates enterprise model pool failover readiness
// and 7-day call volume / latency / error rates from PG17 traces.
func (s *Server) handleModelHealthSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可查看模型池健康与灾备摘要"})
		return
	}

	var chatCnt, embedCnt, vlmCnt, rerankCnt int
	type traceAgg struct {
		calls, errors int
		avgDur, avgTTFT float64
	}
	aggByModel := make(map[string]traceAgg)
	var totalCalls7d, totalErrors7d int

	if s.store != nil && s.store.Pool != nil {
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT COALESCE(model_id,''), COUNT(*), COUNT(*) FILTER (WHERE status='error'),
			       COALESCE(AVG(duration_ms),0), COALESCE(AVG(first_token_ms),0)
			FROM traces
			WHERE created_at >= NOW() - INTERVAL '7 days'
			GROUP BY model_id
		`); err == nil {
			for rows.Next() {
				var mid string
				var ag traceAgg
				if rows.Scan(&mid, &ag.calls, &ag.errors, &ag.avgDur, &ag.avgTTFT) == nil {
					aggByModel[mid] = ag
					totalCalls7d += ag.calls
					totalErrors7d += ag.errors
				}
			}
			rows.Close()
		}
	}

	items := make([]map[string]any, 0)
	if s.store != nil && s.store.Pool != nil {
		if rows, err := s.store.Pool.Query(ctx, `
			SELECT id, name, model_id, COALESCE(model_type,'chat'), enabled, is_default, COALESCE(capabilities,'{}'::jsonb)
			FROM model_providers
			ORDER BY sort_order ASC, created_at ASC
		`); err == nil {
			for rows.Next() {
				var id, name, mid, mtype string
				var enabled, isDef bool
				var capsRaw []byte
				if rows.Scan(&id, &name, &mid, &mtype, &enabled, &isDef, &capsRaw) == nil {
					mt := strings.ToLower(strings.TrimSpace(mtype))
					var caps map[string]any
					_ = json.Unmarshal(capsRaw, &caps)
					supportsVision, _ := caps["supports_vision"].(bool)
					if enabled {
						switch mt {
						case "embedding":
							embedCnt++
						case "vlm", "vision":
							vlmCnt++
						case "rerank":
							rerankCnt++
						case "audio", "asr", "stt", "tts", "speech":
							// Speech/ASR models are tracked separately and never counted as chat failover models
						default:
							if isChatModelType(mt) {
								chatCnt++
							}
							if supportsVision {
								vlmCnt++
							}
						}
					}
					ag := aggByModel[mid]
					items = append(items, map[string]any{
						"id":               id,
						"name":             name,
						"model_id":         mid,
						"model_type":       mt,
						"enabled":          enabled,
						"is_default":       isDef,
						"calls_7d":         ag.calls,
						"errors_7d":        ag.errors,
						"success_rate_pct": computePercent(ag.calls-ag.errors, ag.calls),
						"avg_latency_ms":   int(ag.avgDur + 0.5),
						"avg_ttft_ms":      int(ag.avgTTFT + 0.5),
					})
				}
			}
			rows.Close()
		}
	}

	readiness := evaluateModelPoolReadiness(chatCnt, embedCnt, vlmCnt, rerankCnt)
	writeJSON(w, http.StatusOK, map[string]any{
		"readiness":            readiness,
		"readiness_score":      readiness.ReadinessScore,
		"has_failover_backup":  readiness.HasFailoverBackup,
		"total_calls_7d":       totalCalls7d,
		"total_errors_7d":      totalErrors7d,
		"success_rate_7d_pct":  computePercent(totalCalls7d-totalErrors7d, totalCalls7d),
		"items":                items,
	})
}
