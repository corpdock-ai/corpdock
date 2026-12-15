package api

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

type BenchmarkRunRecord struct {
	ID               string          `json:"id"`
	DatasetID        string          `json:"dataset_id"`
	DatasetName      string          `json:"dataset_name"`
	Category         string          `json:"category"`
	RunLabel         string          `json:"run_label"`
	GitCommit        string          `json:"git_commit"`
	EmbeddingModel   string          `json:"embedding_model"`
	EmbeddingBaseURL string          `json:"embedding_base_url"`
	RerankModel      string          `json:"rerank_model"`
	ChatModel        string          `json:"chat_model"`
	ParserEngine     string          `json:"parser_engine"`
	ChunkConfig      json.RawMessage `json:"chunk_config"`
	Status           string          `json:"status"`
	TotalCases       int             `json:"total_cases"`
	PassedCases      int             `json:"passed_cases"`
	PassRate         float64         `json:"pass_rate"`
	RecallAt5        float64         `json:"recall_at_5"`
	MRR              float64         `json:"mrr"`
	AnswerScore      float64         `json:"answer_score"`
	CitationRate     float64         `json:"citation_rate"`
	AvgLatencyMs     int64           `json:"avg_latency_ms"`
	P95LatencyMs     int64           `json:"p95_latency_ms"`
	IngestMs         int64           `json:"ingest_ms"`
	Metrics          json.RawMessage `json:"metrics"`
	CaseResults      json.RawMessage `json:"case_results,omitempty"`
	Notes            string          `json:"notes"`
	CreatedBy        string          `json:"created_by"`
	CreatedAt        time.Time       `json:"created_at"`
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func normalizeJSONRaw(raw json.RawMessage, fallback string) string {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return fallback
	}
	return s
}

func (s *Server) handleCreateBenchmarkRun(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可写入基准评测记录"})
		return
	}
	var body BenchmarkRunRecord
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	body.DatasetID = strings.TrimSpace(body.DatasetID)
	body.DatasetName = strings.TrimSpace(body.DatasetName)
	if body.DatasetID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "dataset_id is required"})
		return
	}
	if body.DatasetName == "" {
		body.DatasetName = body.DatasetID
	}
	if strings.TrimSpace(body.Category) == "" {
		body.Category = "rag"
	}
	if strings.TrimSpace(body.Status) == "" {
		body.Status = "completed"
	}
	if body.TotalCases > 0 && body.PassRate == 0 && body.PassedCases > 0 {
		body.PassRate = round2(float64(body.PassedCases) / float64(body.TotalCases) * 100.0)
	}
	id := "bmr-" + uuid.NewString()[:8]
	chunkCfg := normalizeJSONRaw(body.ChunkConfig, "{}")
	metricsJSON := normalizeJSONRaw(body.Metrics, "{}")
	casesJSON := normalizeJSONRaw(body.CaseResults, "[]")

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO benchmark_runs (
			id, dataset_id, dataset_name, category, run_label, git_commit,
			embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
			chunk_config, status, total_cases, passed_cases, pass_rate,
			recall_at_5, mrr, answer_score, citation_rate,
			avg_latency_ms, p95_latency_ms, ingest_ms,
			metrics, case_results, notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,
			$7,$8,$9,$10,$11,
			$12::jsonb,$13,$14,$15,$16,
			$17,$18,$19,$20,
			$21,$22,$23,
			$24::jsonb,$25::jsonb,$26,$27
		)
	`, id, body.DatasetID, body.DatasetName, body.Category, strings.TrimSpace(body.RunLabel), strings.TrimSpace(body.GitCommit),
		strings.TrimSpace(body.EmbeddingModel), strings.TrimSpace(body.EmbeddingBaseURL), strings.TrimSpace(body.RerankModel),
		strings.TrimSpace(body.ChatModel), strings.TrimSpace(body.ParserEngine),
		chunkCfg, body.Status, body.TotalCases, body.PassedCases, round2(body.PassRate),
		round2(body.RecallAt5), round2(body.MRR), round2(body.AnswerScore), round2(body.CitationRate),
		body.AvgLatencyMs, body.P95LatencyMs, body.IngestMs,
		metricsJSON, casesJSON, strings.TrimSpace(body.Notes), p.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_benchmark_run", "benchmark_run", id, map[string]any{
		"dataset_id": body.DatasetID, "embedding_model": body.EmbeddingModel, "pass_rate": body.PassRate, "recall_at_5": body.RecallAt5,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":              id,
		"dataset_id":      body.DatasetID,
		"embedding_model": body.EmbeddingModel,
		"pass_rate":       round2(body.PassRate),
		"recall_at_5":     round2(body.RecallAt5),
	})
}

func (s *Server) handleListBenchmarkRuns(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可查看基准评测历史"})
		return
	}
	q := r.URL.Query()
	datasetID := strings.TrimSpace(q.Get("dataset_id"))
	embModel := strings.TrimSpace(q.Get("embedding_model"))
	runLabel := strings.TrimSpace(q.Get("run_label"))
	category := strings.TrimSpace(q.Get("category"))
	includeCases := q.Get("include_cases") == "1" || q.Get("include_cases") == "true"
	limit := 100
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 && v <= 500 {
		limit = v
	}

	conds := []string{"1=1"}
	args := []any{}
	addCond := func(col, val string) {
		if val != "" {
			args = append(args, val)
			conds = append(conds, fmt.Sprintf("%s=$%d", col, len(args)))
		}
	}
	addCond("dataset_id", datasetID)
	addCond("embedding_model", embModel)
	addCond("run_label", runLabel)
	addCond("category", category)

	args = append(args, limit)
	selectCases := "'[]'::jsonb"
	if includeCases {
		selectCases = "case_results"
	}
	sqlStmt := fmt.Sprintf(`
		SELECT id, dataset_id, dataset_name, category, run_label, git_commit,
		       embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
		       chunk_config, status, total_cases, passed_cases, pass_rate,
		       recall_at_5, mrr, answer_score, citation_rate,
		       avg_latency_ms, p95_latency_ms, ingest_ms,
		       metrics, %s, notes, created_by, created_at
		FROM benchmark_runs
		WHERE %s
		ORDER BY created_at DESC
		LIMIT $%d
	`, selectCases, strings.Join(conds, " AND "), len(args))

	rows, err := s.store.Pool.Query(r.Context(), sqlStmt, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]BenchmarkRunRecord, 0)
	for rows.Next() {
		var rec BenchmarkRunRecord
		if err := rows.Scan(
			&rec.ID, &rec.DatasetID, &rec.DatasetName, &rec.Category, &rec.RunLabel, &rec.GitCommit,
			&rec.EmbeddingModel, &rec.EmbeddingBaseURL, &rec.RerankModel, &rec.ChatModel, &rec.ParserEngine,
			&rec.ChunkConfig, &rec.Status, &rec.TotalCases, &rec.PassedCases, &rec.PassRate,
			&rec.RecallAt5, &rec.MRR, &rec.AnswerScore, &rec.CitationRate,
			&rec.AvgLatencyMs, &rec.P95LatencyMs, &rec.IngestMs,
			&rec.Metrics, &rec.CaseResults, &rec.Notes, &rec.CreatedBy, &rec.CreatedAt,
		); err == nil {
			if !includeCases {
				rec.CaseResults = nil
			}
			items = append(items, rec)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

func (s *Server) handleGetBenchmarkRun(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可查看基准评测详情"})
		return
	}
	id := r.PathValue("id")
	var rec BenchmarkRunRecord
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT id, dataset_id, dataset_name, category, run_label, git_commit,
		       embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
		       chunk_config, status, total_cases, passed_cases, pass_rate,
		       recall_at_5, mrr, answer_score, citation_rate,
		       avg_latency_ms, p95_latency_ms, ingest_ms,
		       metrics, case_results, notes, created_by, created_at
		FROM benchmark_runs WHERE id=$1
	`, id).Scan(
		&rec.ID, &rec.DatasetID, &rec.DatasetName, &rec.Category, &rec.RunLabel, &rec.GitCommit,
		&rec.EmbeddingModel, &rec.EmbeddingBaseURL, &rec.RerankModel, &rec.ChatModel, &rec.ParserEngine,
		&rec.ChunkConfig, &rec.Status, &rec.TotalCases, &rec.PassedCases, &rec.PassRate,
		&rec.RecallAt5, &rec.MRR, &rec.AnswerScore, &rec.CitationRate,
		&rec.AvgLatencyMs, &rec.P95LatencyMs, &rec.IngestMs,
		&rec.Metrics, &rec.CaseResults, &rec.Notes, &rec.CreatedBy, &rec.CreatedAt,
	)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "benchmark run not found"})
		return
	}
	writeJSON(w, http.StatusOK, rec)
}

func (s *Server) handleDeleteBenchmarkRun(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超管可删除基准评测记录"})
		return
	}
	id := r.PathValue("id")
	tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM benchmark_runs WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "benchmark run not found"})
		return
	}
	s.audit(r.Context(), r, "delete_benchmark_run", "benchmark_run", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func computeBenchmarkDelta(base, target BenchmarkRunRecord) map[string]any {
	return map[string]any{
		"pass_rate_delta":      round2(target.PassRate - base.PassRate),
		"recall_at_5_delta":    round2(target.RecallAt5 - base.RecallAt5),
		"mrr_delta":            round2(target.MRR - base.MRR),
		"answer_score_delta":   round2(target.AnswerScore - base.AnswerScore),
		"citation_rate_delta":  round2(target.CitationRate - base.CitationRate),
		"avg_latency_ms_delta": target.AvgLatencyMs - base.AvgLatencyMs,
		"p95_latency_ms_delta": target.P95LatencyMs - base.P95LatencyMs,
		"ingest_ms_delta":      target.IngestMs - base.IngestMs,
	}
}

func (s *Server) handleCompareBenchmarkRuns(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可对比基准评测记录"})
		return
	}
	q := r.URL.Query()
	baseID := strings.TrimSpace(q.Get("base_id"))
	targetID := strings.TrimSpace(q.Get("target_id"))

	loadByID := func(id string) (BenchmarkRunRecord, error) {
		var rec BenchmarkRunRecord
		err := s.store.Pool.QueryRow(r.Context(), `
			SELECT id, dataset_id, dataset_name, category, run_label, git_commit,
			       embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
			       chunk_config, status, total_cases, passed_cases, pass_rate,
			       recall_at_5, mrr, answer_score, citation_rate,
			       avg_latency_ms, p95_latency_ms, ingest_ms,
			       metrics, '[]'::jsonb, notes, created_by, created_at
			FROM benchmark_runs WHERE id=$1
		`, id).Scan(
			&rec.ID, &rec.DatasetID, &rec.DatasetName, &rec.Category, &rec.RunLabel, &rec.GitCommit,
			&rec.EmbeddingModel, &rec.EmbeddingBaseURL, &rec.RerankModel, &rec.ChatModel, &rec.ParserEngine,
			&rec.ChunkConfig, &rec.Status, &rec.TotalCases, &rec.PassedCases, &rec.PassRate,
			&rec.RecallAt5, &rec.MRR, &rec.AnswerScore, &rec.CitationRate,
			&rec.AvgLatencyMs, &rec.P95LatencyMs, &rec.IngestMs,
			&rec.Metrics, &rec.CaseResults, &rec.Notes, &rec.CreatedBy, &rec.CreatedAt,
		)
		rec.CaseResults = nil
		return rec, err
	}

	if baseID != "" && targetID != "" {
		base, err1 := loadByID(baseID)
		target, err2 := loadByID(targetID)
		if err1 != nil || err2 != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "base_id 或 target_id 对应的评测记录不存在"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"mode":   "pair",
			"base":   base,
			"target": target,
			"delta":  computeBenchmarkDelta(base, target),
		})
		return
	}

	// Cross-dataset matrix mode: compare latest run per dataset for two embedding models or two run labels
	baseEmb := strings.TrimSpace(q.Get("base_embedding"))
	targetEmb := strings.TrimSpace(q.Get("target_embedding"))
	baseLabel := strings.TrimSpace(q.Get("base_label"))
	targetLabel := strings.TrimSpace(q.Get("target_label"))
	modeFilter := strings.TrimSpace(q.Get("mode"))
	if modeFilter == "all" {
		modeFilter = ""
	}

	loadLatestByFilter := func(col, val string) (map[string]BenchmarkRunRecord, error) {
		res := map[string]BenchmarkRunRecord{}
		if val == "" {
			return res, nil
		}
		whereClause := fmt.Sprintf("WHERE %s=$1", col)
		args := []any{val}
		if modeFilter != "" {
			whereClause += " AND COALESCE(metrics->>'mode', '')=$2"
			args = append(args, modeFilter)
		}
		rows, err := s.store.Pool.Query(r.Context(), fmt.Sprintf(`
			SELECT DISTINCT ON (dataset_id)
			       id, dataset_id, dataset_name, category, run_label, git_commit,
			       embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
			       chunk_config, status, total_cases, passed_cases, pass_rate,
			       recall_at_5, mrr, answer_score, citation_rate,
			       avg_latency_ms, p95_latency_ms, ingest_ms,
			       metrics, '[]'::jsonb, notes, created_by, created_at
			FROM benchmark_runs
			%s
			ORDER BY dataset_id, created_at DESC
		`, whereClause), args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var rec BenchmarkRunRecord
			if rows.Scan(
				&rec.ID, &rec.DatasetID, &rec.DatasetName, &rec.Category, &rec.RunLabel, &rec.GitCommit,
				&rec.EmbeddingModel, &rec.EmbeddingBaseURL, &rec.RerankModel, &rec.ChatModel, &rec.ParserEngine,
				&rec.ChunkConfig, &rec.Status, &rec.TotalCases, &rec.PassedCases, &rec.PassRate,
				&rec.RecallAt5, &rec.MRR, &rec.AnswerScore, &rec.CitationRate,
				&rec.AvgLatencyMs, &rec.P95LatencyMs, &rec.IngestMs,
				&rec.Metrics, &rec.CaseResults, &rec.Notes, &rec.CreatedBy, &rec.CreatedAt,
			) == nil {
				rec.CaseResults = nil
				res[rec.DatasetID] = rec
			}
		}
		return res, nil
	}

	col, bVal, tVal := "embedding_model", baseEmb, targetEmb
	if baseLabel != "" && targetLabel != "" {
		col, bVal, tVal = "run_label", baseLabel, targetLabel
	}
	if bVal == "" || tVal == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请传入 base_id+target_id，或 base_embedding+target_embedding，或 base_label+target_label"})
		return
	}
	baseMap, err1 := loadLatestByFilter(col, bVal)
	targetMap, err2 := loadLatestByFilter(col, tVal)
	if err1 != nil || err2 != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query benchmark runs failed"})
		return
	}

	comparisons := make([]map[string]any, 0)
	var sumBasePass, sumTargetPass, sumBaseRecall, sumTargetRecall, sumBaseMRR, sumTargetMRR float64
	var sumBaseLat, sumTargetLat int64
	matched := 0
	for dsID, bRec := range baseMap {
		tRec, ok := targetMap[dsID]
		if !ok {
			continue
		}
		matched++
		sumBasePass += bRec.PassRate
		sumTargetPass += tRec.PassRate
		sumBaseRecall += bRec.RecallAt5
		sumTargetRecall += tRec.RecallAt5
		sumBaseMRR += bRec.MRR
		sumTargetMRR += tRec.MRR
		sumBaseLat += bRec.AvgLatencyMs
		sumTargetLat += tRec.AvgLatencyMs
		comparisons = append(comparisons, map[string]any{
			"dataset_id":   dsID,
			"dataset_name": bRec.DatasetName,
			"category":     bRec.Category,
			"base":         bRec,
			"target":       tRec,
			"delta":        computeBenchmarkDelta(bRec, tRec),
		})
	}
	sort.Slice(comparisons, func(i, j int) bool {
		a, _ := comparisons[i]["dataset_id"].(string)
		b, _ := comparisons[j]["dataset_id"].(string)
		return a < b
	})
	summary := map[string]any{"matched_datasets": matched}
	if matched > 0 {
		n := float64(matched)
		summary["base_avg_pass_rate"] = round2(sumBasePass / n)
		summary["target_avg_pass_rate"] = round2(sumTargetPass / n)
		summary["pass_rate_delta"] = round2((sumTargetPass - sumBasePass) / n)
		summary["base_avg_recall_at_5"] = round2(sumBaseRecall / n)
		summary["target_avg_recall_at_5"] = round2(sumTargetRecall / n)
		summary["recall_at_5_delta"] = round2((sumTargetRecall - sumBaseRecall) / n)
		summary["base_avg_mrr"] = round2(sumBaseMRR / n)
		summary["target_avg_mrr"] = round2(sumTargetMRR / n)
		summary["mrr_delta"] = round2((sumTargetMRR - sumBaseMRR) / n)
		summary["base_avg_latency_ms"] = sumBaseLat / int64(matched)
		summary["target_avg_latency_ms"] = sumTargetLat / int64(matched)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"mode":        "matrix",
		"dimension":   col,
		"base_key":    bVal,
		"target_key":  tVal,
		"summary":     summary,
		"comparisons": comparisons,
	})
}

func (s *Server) handleBenchmarkSummary(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可查看基准汇总"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT DISTINCT ON (dataset_id, embedding_model)
		       id, dataset_id, dataset_name, category, run_label, embedding_model,
		       rerank_model, chat_model, parser_engine, total_cases, passed_cases,
		       pass_rate, recall_at_5, mrr, answer_score, citation_rate, avg_latency_ms, ingest_ms, created_at
		FROM benchmark_runs
		ORDER BY dataset_id, embedding_model, created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	latest := make([]map[string]any, 0)
	datasetSet := map[string]bool{}
	embeddingSet := map[string]bool{}
	for rows.Next() {
		var id, dsID, dsName, cat, lbl, emb, rr, chat, parser string
		var tot, passed int
		var pr, rec5, mrr, ans, cit float64
		var avgLat, ingestMs int64
		var createdAt time.Time
		if rows.Scan(&id, &dsID, &dsName, &cat, &lbl, &emb, &rr, &chat, &parser, &tot, &passed, &pr, &rec5, &mrr, &ans, &cit, &avgLat, &ingestMs, &createdAt) == nil {
			datasetSet[dsID] = true
			if emb != "" {
				embeddingSet[emb] = true
			}
			latest = append(latest, map[string]any{
				"id": id, "dataset_id": dsID, "dataset_name": dsName, "category": cat,
				"run_label": lbl, "embedding_model": emb, "rerank_model": rr, "chat_model": chat,
				"parser_engine": parser, "total_cases": tot, "passed_cases": passed,
				"pass_rate": pr, "recall_at_5": rec5, "mrr": mrr, "answer_score": ans,
				"citation_rate": cit, "avg_latency_ms": avgLat, "ingest_ms": ingestMs,
				"created_at": createdAt,
			})
		}
	}
	var totalRuns int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM benchmark_runs`).Scan(&totalRuns)

	embModels := make([]string, 0, len(embeddingSet))
	for k := range embeddingSet {
		embModels = append(embModels, k)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"total_runs":       totalRuns,
		"unique_datasets":  len(datasetSet),
		"embedding_models": embModels,
		"latest":           latest,
	})
}
