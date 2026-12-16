package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/google/uuid"
)

type benchmarkDatasetDoc struct {
	Filename string `json:"filename"`
	Content  string `json:"content,omitempty"`
	FilePath string `json:"file_path,omitempty"`
}

type benchmarkDatasetCase struct {
	ID              string   `json:"id"`
	Query           string   `json:"query"`
	GoldDocs        []string `json:"gold_docs"`
	ExpectedAnswers []string `json:"expected_answers"`
	Answerable      *bool    `json:"answerable,omitempty"`
}

type benchmarkDatasetFile struct {
	DatasetID             string                 `json:"dataset_id"`
	DatasetName           string                 `json:"dataset_name"`
	Category              string                 `json:"category"`
	Language              string                 `json:"language"`
	Source                string                 `json:"source"`
	Description           string                 `json:"description"`
	ChunkSize             int                    `json:"chunk_size"`
	ChunkOverlap          int                    `json:"chunk_overlap"`
	ChunkingConfig        map[string]any         `json:"chunking_config,omitempty"`
	ImageProcessingConfig map[string]any         `json:"image_processing_config,omitempty"`
	Documents             []benchmarkDatasetDoc  `json:"documents"`
	Cases                 []benchmarkDatasetCase `json:"cases"`
}

type BenchmarkSuiteSummary struct {
	DatasetID      string              `json:"dataset_id"`
	DatasetName    string              `json:"dataset_name"`
	Category       string              `json:"category"`
	GroupID        string              `json:"group_id"`
	GroupName      string              `json:"group_name"`
	Language       string              `json:"language"`
	Source         string              `json:"source"`
	Description    string              `json:"description"`
	DocCount       int                 `json:"doc_count"`
	CaseCount      int                 `json:"case_count"`
	IsPDF          bool                `json:"is_pdf"`
	Ready          bool                `json:"ready"`
	MissingFiles   []string            `json:"missing_files,omitempty"`
	LatestE2E      *BenchmarkRunRecord `json:"latest_e2e,omitempty"`
	LatestRetrieve *BenchmarkRunRecord `json:"latest_retrieval,omitempty"`
	BestE2E        *BenchmarkRunRecord `json:"best_e2e,omitempty"`
}

type BenchmarkGroupInfo struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	SuiteIDs    []string `json:"suite_ids"`
	ReadyCount  int      `json:"ready_count"`
	TotalCases  int      `json:"total_cases"`
}

type CompetitorBaselineRef struct {
	BenchmarkName string   `json:"benchmark_name"`
	Domain        string   `json:"domain"`
	DatasetIDs    []string `json:"dataset_ids"`
	NaiveRAG      string   `json:"naive_rag"`
	OpenSourceRef string   `json:"open_source_ref"`
	FrontierRef   string   `json:"frontier_ref"`
	SourceNote    string   `json:"source_note"`
}

var (
	benchCancelMu sync.Mutex
	benchCancels  = map[string]context.CancelFunc{}
	benchNumRe    = regexp.MustCompile(`-?\d[\d,]*(?:\.\d+)?`)
)

func resolveBenchmarksDir() string {
	candidates := []string{}
	if envDir := strings.TrimSpace(os.Getenv("CORPDOCK_BENCHMARKS_DIR")); envDir != "" {
		candidates = append(candidates, envDir)
	}
	candidates = append(candidates, "/app/benchmarks", "./benchmarks", "../benchmarks")
	for _, dir := range candidates {
		if st, err := os.Stat(filepath.Join(dir, "datasets")); err == nil && st.IsDir() {
			return dir
		}
	}
	return "/app/benchmarks"
}

func classifyBenchmarkGroup(ds benchmarkDatasetFile) (string, string, string) {
	id := strings.ToLower(ds.DatasetID)
	cat := strings.ToLower(ds.Category)
	switch {
	case strings.HasSuffix(id, "_xl"):
		return "xl_scale", "大规模 XL 压测集", "10 倍量级大规模基准（100～500 文档 / 150～300 题，覆盖 CMRC/SQuAD2/HotpotQA/2Wiki/PubMedQA/BEIR SciFact/FinanceBench 全集/ConvFinQA/中英混排/500 文档企业大海捞针）"
	case id == "cmrc2018_zh" || id == "drcd_zh" || id == "rgb_zh_fact" || id == "webqa_zh":
		return "core_zh", "核心中文基准", "CMRC2018 / DRCD / RGB / WebQA 四大标准中文阅读理解与抗噪集"
	case id == "hotpotqa_multihop" || id == "tatqa_table" || id == "squad_v2_refusal" ||
		strings.Contains(id, "multihop") || strings.Contains(id, "adversarial") || strings.Contains(id, "refusal"):
		return "reasoning_table", "多跳表格与反幻觉", "HotpotQA / 2Wiki 多跳推理、TAT-QA 财务计算、SQuAD 2.0 拒答与对抗压测"
	case strings.Contains(id, "financebench") || strings.Contains(id, "finqa") || strings.Contains(cat, "financial"):
		return "finance_10k", "财务年报与指标计算", "PatronusAI FinanceBench 美股 SEC 10-K 与中文上市公司跨期财报计算"
	case strings.Contains(id, "visual") || strings.Contains(id, "slidedeck") || strings.Contains(id, "infographic"):
		return "visual_charts", "视觉图表与 PPT", "Pew 信息图与 SlideShare 多模态幻灯片图表理解评测"
	case strings.Contains(id, "formula") || strings.Contains(id, "mineru") || strings.Contains(id, "mega") ||
		strings.Contains(id, "cn_report") || strings.Contains(id, "manual") || strings.Contains(id, "hardware") ||
		strings.Contains(id, "tech_specs") || strings.Contains(id, "graphrag"):
		return "academic_manuals", "学术论文与超长手册", "公式论文、DeepSeek-R1/Docling/GraphRAG/Qwen2.5 报告、196页《南瓜书》、82MB GPT-4V 与256页硬件手册"
	default:
		return "industry_domain", "法务医疗运维与白皮书", "信通院中文白皮书、企业法务合同、PubMedQA 生物医学与 DevOps 排障手册"
	}
}

func loadAllBenchmarkDatasets() ([]benchmarkDatasetFile, string, error) {
	root := resolveBenchmarksDir()
	dsDir := filepath.Join(root, "datasets")
	entries, err := os.ReadDir(dsDir)
	if err != nil {
		return nil, root, err
	}
	out := make([]benchmarkDatasetFile, 0, len(entries))
	for _, ent := range entries {
		if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dsDir, ent.Name()))
		if err != nil {
			continue
		}
		var ds benchmarkDatasetFile
		if err := json.Unmarshal(raw, &ds); err != nil || strings.TrimSpace(ds.DatasetID) == "" {
			continue
		}
		out = append(out, ds)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].DatasetID < out[j].DatasetID
	})
	return out, root, nil
}

func publishedCompetitorBaselines() []CompetitorBaselineRef {
	return []CompetitorBaselineRef{
		{
			BenchmarkName: "FinanceBench (SEC 10-K)",
			Domain:        "美股上市公司年报多表财务",
			DatasetIDs:    []string{"complex_pdf_financebench_10k", "complex_pdf_financebench_4industries", "financebench_full_150_xl"},
			NaiveRAG:      "25%–30% (向量切分易丢表头)",
			OpenSourceRef: "65%–78% (表格版面解析+重排)",
			FrontierRef:   "82%–91% (多步 Agentic RAG)",
			SourceNote:    "PatronusAI FinanceBench 论文与 2025–2026 公开评测综述",
		},
		{
			BenchmarkName: "MMLongBench-Doc (多模态长文档)",
			Domain:        "视觉图表 / PPT / 扫描件 / 长手册",
			DatasetIDs:    []string{"complex_pdf_visual_infographics", "complex_pdf_visual_slidedecks", "complex_pdf_hardware_and_nlp", "complex_pdf_enterprise_domains"},
			NaiveRAG:      "22%–35% (纯文本解析丢图表)",
			OpenSourceRef: "44.9% (GPT-4o 原生基线 F1)",
			FrontierRef:   "60%+ (长上下文视觉 OCR + VLM)",
			SourceNote:    "MMLongBench-Doc (OpenReview / BenchLM 公开基线)",
		},
		{
			BenchmarkName: "MultiHop-RAG / HotpotQA",
			Domain:        "跨文档多跳桥接、时序与对比推理",
			DatasetIDs:    []string{"hotpotqa_multihop", "twowiki_multihop", "multihop_rag_news", "hotpotqa_multihop_xl", "twowiki_multihop_xl"},
			NaiveRAG:      "52%–68% (单次 Top-K 易漏桥接页)",
			OpenSourceRef: "75%–86% (混合检索 + 交叉重排)",
			FrontierRef:   "88%–95% (Agent 多轮检索 / IRCoT)",
			SourceNote:    "MultiHop-RAG (COLM 2024) 与 HotpotQA / 2Wiki 社区基线",
		},
		{
			BenchmarkName: "LegalBench-RAG / 条款精检",
			Domain:        "合同条款 / 开源协议 / 合规边界",
			DatasetIDs:    []string{"legal_contract_rag"},
			NaiveRAG:      "58%–70% (细粒度条款易错位)",
			OpenSourceRef: "78%–88% (结构化标题切分+重排)",
			FrontierRef:   "90%+ (精确条款溯源 + 拒答护栏)",
			SourceNote:    "LegalBench-RAG / Global Legal Bench 公开口径",
		},
		{
			BenchmarkName: "中文百科与抗噪 (CMRC / DRCD / RGB)",
			Domain:        "简体/繁体中文事实检索与抗干扰",
			DatasetIDs:    []string{"cmrc2018_zh", "drcd_zh", "rgb_zh_fact", "webqa_zh", "cmrc2018_zh_xl"},
			NaiveRAG:      "72%–82% (通用英文向量中文偏弱)",
			OpenSourceRef: "88%–95% (BGE-M3 + 中文分词混合检索)",
			FrontierRef:   "96%–100% (混合召回 + BGE Reranker v2)",
			SourceNote:    "CMRC2018 / DRCD / RGB 中文 RAG 公开基线",
		},
		{
			BenchmarkName: "PubMedQA (生物医学临床循证)",
			Domain:        "临床试验摘要 Yes/No/Maybe 证据推理",
			DatasetIDs:    []string{"pubmedqa_bio_en", "pubmedqa_bio_xl"},
			NaiveRAG:      "62%–70% (易混淆背景与结论)",
			OpenSourceRef: "75%–79% (人类专家基线 78%)",
			FrontierRef:   "80%–85% (医学领域精排 + 循证护栏)",
			SourceNote:    "Jin et al. PubMedQA 官方排行榜与人类专家基线",
		},
		{
			BenchmarkName: "RAGBench-TechQA (研发排障工单)",
			Domain:        "错误码 / 配置参数 / 运维手册定位",
			DatasetIDs:    []string{"code_api_docs_rag"},
			NaiveRAG:      "54%–66% (纯向量易漏精确错误码)",
			OpenSourceRef: "78%–86% (BM25/pg_trgm 混合精确匹配)",
			FrontierRef:   "90%+ (精确字面 grep + 混合重排)",
			SourceNote:    "Galileo RAGBench TechQA 公开评测基准",
		},
		{
			BenchmarkName: "FinQA / TAT-QA (表格财务计算)",
			Domain:        "中英文财报多表数值读取与同比/比率计算",
			DatasetIDs:    []string{"tatqa_table", "finqa_zh_reports", "convfinqa_xl"},
			NaiveRAG:      "48%–62% (切块截断表头或算错单位)",
			OpenSourceRef: "74%–84% (表格感知切分 + 重排)",
			FrontierRef:   "88%–95% (表格结构保真 + 工具推理)",
			SourceNote:    "Chen et al. FinQA / Zhu et al. TAT-QA 公开基线",
		},
		{
			BenchmarkName: "arXiv 学术长论文与公式表格",
			Domain:        "密集 LaTeX 公式 / 多栏大表 / 指标提取",
			DatasetIDs:    []string{"complex_pdf_formulas", "complex_pdf_tech_specs", "complex_pdf_graphrag_qwen", "complex_pdf_rag_surveys"},
			NaiveRAG:      "42%–58% (双栏错序/公式乱码/表头断行)",
			OpenSourceRef: "76%–86% (版面分析 + 表格转 Markdown)",
			FrontierRef:   "90%–98% (OpenDataLoader/Docling + 多步核验)",
			SourceNote:    "OmniDocBench / Docling / OpenDataLoader 公开 PDF 解析对比",
		},
		{
			BenchmarkName: "BEIR / MTEB SciFact (科学文献检索)",
			Domain:        "大规模科研摘要证据召回与抗硬干扰",
			DatasetIDs:    []string{"scifact_ir_xl"},
			NaiveRAG:      "58%–66% (单路密集向量易受专业词混淆)",
			OpenSourceRef: "72%–82% (BM25 + BGE-M3 混合检索)",
			FrontierRef:   "85%–94% (混合召回 + Cross-Encoder 精排)",
			SourceNote:    "BEIR / MTEB SciFact 公开检索排行榜 (Recall@5 / nDCG)",
		},
	}
}

func (s *Server) handleListBenchmarkSuites(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可查看系统基准评测集"})
		return
	}
	datasets, root, err := loadAllBenchmarkDatasets()
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"benchmarks_dir":       root,
			"suites":               []BenchmarkSuiteSummary{},
			"groups":               []BenchmarkGroupInfo{},
			"competitor_baselines": publishedCompetitorBaselines(),
			"warning":              "未在服务端挂载目录检测到 benchmarks/datasets，请检查 docker-compose 挂载配置",
		})
		return
	}

	// Fetch latest e2e, latest retrieval, and best e2e run per dataset from PostgreSQL
	latestE2E := map[string]BenchmarkRunRecord{}
	bestE2E := map[string]BenchmarkRunRecord{}
	latestRet := map[string]BenchmarkRunRecord{}
	if s.store != nil && s.store.Pool != nil {
		rows, qErr := s.store.Pool.Query(r.Context(), `
			SELECT id, dataset_id, dataset_name, category, run_label, git_commit,
			       embedding_model, embedding_base_url, rerank_model, chat_model, parser_engine,
			       chunk_config, status, total_cases, passed_cases, pass_rate,
			       recall_at_5, mrr, answer_score, citation_rate,
			       avg_latency_ms, p95_latency_ms, ingest_ms,
			       metrics, '[]'::jsonb, notes, created_by, created_at
			FROM benchmark_runs
			ORDER BY created_at DESC
			LIMIT 500
		`)
		if qErr == nil {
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
					mode := ""
					var mm map[string]any
					if json.Unmarshal(rec.Metrics, &mm) == nil {
						if mStr, ok := mm["mode"].(string); ok {
							mode = mStr
						}
					}
					isE2E := mode == "e2e" || (mode == "" && rec.AvgLatencyMs >= 2000)
					if isE2E {
						if _, ok := latestE2E[rec.DatasetID]; !ok {
							latestE2E[rec.DatasetID] = rec
						}
						prev, exists := bestE2E[rec.DatasetID]
						if !exists || rec.PassRate > prev.PassRate || (rec.PassRate == prev.PassRate && rec.RecallAt5 > prev.RecallAt5) ||
							(rec.PassRate == prev.PassRate && rec.RecallAt5 == prev.RecallAt5 && rec.MRR > prev.MRR) {
							bestE2E[rec.DatasetID] = rec
						}
					} else {
						if _, ok := latestRet[rec.DatasetID]; !ok {
							latestRet[rec.DatasetID] = rec
						}
					}
				}
			}
		}
	}

	groupOrder := []string{"xl_scale", "core_zh", "reasoning_table", "finance_10k", "visual_charts", "academic_manuals", "industry_domain"}
	groupMap := map[string]*BenchmarkGroupInfo{}
	suites := make([]BenchmarkSuiteSummary, 0, len(datasets))

	for _, ds := range datasets {
		gid, gname, gdesc := classifyBenchmarkGroup(ds)
		isPDF := false
		missing := []string{}
		for _, doc := range ds.Documents {
			if strings.TrimSpace(doc.FilePath) != "" {
				isPDF = true
				fullPath := filepath.Join(root, filepath.Clean(doc.FilePath))
				if _, stErr := os.Stat(fullPath); stErr != nil {
					missing = append(missing, doc.Filename)
				}
			}
		}
		ready := len(missing) == 0
		item := BenchmarkSuiteSummary{
			DatasetID:    ds.DatasetID,
			DatasetName:  ds.DatasetName,
			Category:     ds.Category,
			GroupID:      gid,
			GroupName:    gname,
			Language:     firstNonEmptyLocal(ds.Language, "zh"),
			Source:       ds.Source,
			Description:  ds.Description,
			DocCount:     len(ds.Documents),
			CaseCount:    len(ds.Cases),
			IsPDF:        isPDF,
			Ready:        ready,
			MissingFiles: missing,
		}
		if rRec, ok := latestE2E[ds.DatasetID]; ok {
			cp := rRec
			item.LatestE2E = &cp
		}
		if rRec, ok := bestE2E[ds.DatasetID]; ok {
			cp := rRec
			item.BestE2E = &cp
		}
		if rRec, ok := latestRet[ds.DatasetID]; ok {
			cp := rRec
			item.LatestRetrieve = &cp
		}
		suites = append(suites, item)

		g, ok := groupMap[gid]
		if !ok {
			g = &BenchmarkGroupInfo{ID: gid, Name: gname, Description: gdesc}
			groupMap[gid] = g
		}
		g.SuiteIDs = append(g.SuiteIDs, ds.DatasetID)
		if ready {
			g.ReadyCount++
		}
		g.TotalCases += len(ds.Cases)
	}

	groups := make([]BenchmarkGroupInfo, 0, len(groupOrder))
	for _, gid := range groupOrder {
		if g, ok := groupMap[gid]; ok {
			groups = append(groups, *g)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"benchmarks_dir":       root,
		"total_suites":         len(suites),
		"suites":               suites,
		"groups":               groups,
		"competitor_baselines": publishedCompetitorBaselines(),
	})
}

func (s *Server) handleListBenchmarkBatchJobs(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可查看批量评测任务"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, job_type, resource_id, status, progress_pct, stage, message,
		       COALESCE(result_json, '{}'::jsonb), COALESCE(error, ''), COALESCE(created_by, ''),
		       started_at, finished_at, updated_at
		FROM async_jobs
		WHERE job_type='benchmark_batch'
		ORDER BY started_at DESC
		LIMIT 20
	`)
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

func (s *Server) handleCancelBenchmarkBatchJob(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可中止批量评测任务"})
		return
	}
	jobID := strings.TrimSpace(r.PathValue("id"))
	benchCancelMu.Lock()
	cancelFn, ok := benchCancels[jobID]
	benchCancelMu.Unlock()
	if ok && cancelFn != nil {
		cancelFn()
	}
	tag, err := s.store.Pool.Exec(r.Context(), `
		UPDATE async_jobs
		SET status='failed', stage='cancelled', error='管理员已手动中止批量评测', message='已手动中止', finished_at=NOW(), updated_at=NOW()
		WHERE id=$1 AND job_type='benchmark_batch' AND status IN ('queued','running')
	`, jobID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if !ok && tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到运行中的批量评测任务"})
		return
	}
	s.audit(r.Context(), r, "cancel_benchmark_batch", "async_job", jobID, nil)
	writeJSON(w, http.StatusOK, map[string]any{"cancelled": jobID, "was_active": ok})
}

type runBenchmarkBatchRequest struct {
	SuiteIDs     []string `json:"suite_ids"`
	Group        string   `json:"group"`
	Mode         string   `json:"mode"`          // retrieval | e2e
	ParserEngine string   `json:"parser_engine"` // builtin | opendataloader | mineru_cloud | markitdown
	RunLabel     string   `json:"run_label"`
	LimitCases   int      `json:"limit_cases"`
}

func (s *Server) handleRunBenchmarkBatch(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可发起系统基准批量评测"})
		return
	}
	var body runBenchmarkBatchRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode != "e2e" && mode != "retrieval" {
		mode = "retrieval"
	}
	parserEngine := strings.ToLower(strings.TrimSpace(body.ParserEngine))
	switch parserEngine {
	case "builtin", "opendataloader", "mineru_cloud", "markitdown", "paddleocr_vl_cloud":
	default:
		parserEngine = "builtin"
	}
	datasets, root, err := loadAllBenchmarkDatasets()
	if err != nil || len(datasets) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "未检测到可用的 benchmarks/datasets 目录，请检查挂载"})
		return
	}
	byID := map[string]benchmarkDatasetFile{}
	for _, ds := range datasets {
		byID[ds.DatasetID] = ds
	}
	selected := make([]benchmarkDatasetFile, 0)
	seen := map[string]bool{}
	if len(body.SuiteIDs) > 0 {
		for _, id := range body.SuiteIDs {
			id = strings.TrimSpace(id)
			if ds, ok := byID[id]; ok && !seen[id] {
				seen[id] = true
				selected = append(selected, ds)
			}
		}
	} else if g := strings.TrimSpace(body.Group); g != "" {
		for _, ds := range datasets {
			gid, _, _ := classifyBenchmarkGroup(ds)
			if g == "all" || gid == g {
				selected = append(selected, ds)
			}
		}
	}
	if len(selected) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少选择一个评测集或分组"})
		return
	}
	// Check all required PDF files exist locally before launching
	missingMsg := []string{}
	for _, ds := range selected {
		for _, doc := range ds.Documents {
			if strings.TrimSpace(doc.FilePath) != "" {
				fp := filepath.Join(root, filepath.Clean(doc.FilePath))
				if _, stErr := os.Stat(fp); stErr != nil {
					missingMsg = append(missingMsg, fmt.Sprintf("%s(%s)", ds.DatasetID, doc.Filename))
				}
			}
		}
	}
	if len(missingMsg) > 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": "以下评测集缺少本地 PDF 缓存，请先运行 download_complex_pdfs.py: " + strings.Join(missingMsg, ", "),
		})
		return
	}

	runLabel := strings.TrimSpace(body.RunLabel)
	if runLabel == "" {
		runLabel = fmt.Sprintf("ui-batch-%s-%s", mode, time.Now().Format("0102-1504"))
	}
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if authHeader == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "缺少认证令牌"})
		return
	}

	suiteNames := make([]string, 0, len(selected))
	for _, ds := range selected {
		suiteNames = append(suiteNames, ds.DatasetID)
	}
	job, attached, err := s.startOrAttachAsyncJob(
		r.Context(),
		"benchmark_batch",
		"system-benchmarks",
		p.UserID,
		"queued",
		fmt.Sprintf("已入队 %d 套评测集（%s · %s）", len(selected), mode, parserEngine),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if attached {
		writeJSON(w, http.StatusAccepted, map[string]any{
			"job":      job,
			"attached": true,
			"message":  "当前已有批量评测任务在后台执行中，已自动附着实时进度",
		})
		return
	}

	// Register cancellable background context
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	benchCancelMu.Lock()
	benchCancels[job.ID] = cancel
	benchCancelMu.Unlock()

	port := strings.TrimSpace(os.Getenv("CORPDOCK_PORT"))
	if port == "" {
		port = "8080"
	}
	baseURL := "http://127.0.0.1:" + port

	s.audit(r.Context(), r, "run_benchmark_batch", "async_job", job.ID, map[string]any{
		"suites": suiteNames, "mode": mode, "parser_engine": parserEngine, "run_label": runLabel, "limit_cases": body.LimitCases,
	})

	go func() {
		defer s.recoverAsyncJob(job.ID, "benchmark_batch")
		defer func() {
			cancel()
			benchCancelMu.Lock()
			delete(benchCancels, job.ID)
			benchCancelMu.Unlock()
		}()
		s.executeBenchmarkBatchJob(ctx, job.ID, baseURL, authHeader, root, selected, mode, parserEngine, runLabel, body.LimitCases)
	}()

	writeJSON(w, http.StatusAccepted, map[string]any{
		"job":      job,
		"attached": false,
		"suites":   suiteNames,
		"message":  fmt.Sprintf("已启动后台批量评测（%d 套，刷新页面不中断）", len(selected)),
	})
}

type benchSuiteRunOutcome struct {
	DatasetID   string  `json:"dataset_id"`
	DatasetName string  `json:"dataset_name"`
	RunID       string  `json:"run_id,omitempty"`
	PassedCases int     `json:"passed_cases"`
	TotalCases  int     `json:"total_cases"`
	PassRate    float64 `json:"pass_rate"`
	RecallAt5   float64 `json:"recall_at_5"`
	MRR         float64 `json:"mrr"`
	AvgLatMs    int64   `json:"avg_latency_ms"`
	Error       string  `json:"error,omitempty"`
}

func (s *Server) executeBenchmarkBatchJob(
	ctx context.Context,
	jobID, baseURL, authHeader, benchRoot string,
	suites []benchmarkDatasetFile,
	mode, parserEngine, runLabel string,
	limitCases int,
) {
	httpClient := &http.Client{Timeout: 8 * time.Minute}
	results := make([]benchSuiteRunOutcome, 0, len(suites))

	updatePartial := func(pct int, stage, msg string) {
		raw, _ := json.Marshal(map[string]any{
			"mode":          mode,
			"parser_engine": parserEngine,
			"run_label":     runLabel,
			"total_suites":  len(suites),
			"completed":     len(results),
			"suites":        results,
		})
		uCtx, uCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer uCancel()
		_, _ = s.store.Pool.Exec(uCtx, `
			UPDATE async_jobs
			SET progress_pct=$2, stage=$3, message=$4, result_json=$5::jsonb, updated_at=NOW()
			WHERE id=$1 AND status='running'
		`, jobID, pct, stage, msg, string(raw))
	}

	// Resolve default active models once
	embID, embName, embBase, rrID, rrName, chatID, chatName := resolveBenchModelStack(ctx, httpClient, baseURL, authHeader)

	for i, ds := range suites {
		if ctx.Err() != nil {
			s.finishAsyncJob(jobID, map[string]any{"suites": results, "cancelled": true}, fmt.Errorf("批量评测已被中止"))
			return
		}
		basePct := int(float64(i) / float64(len(suites)) * 95.0)
		if basePct < 5 {
			basePct = 5
		}
		updatePartial(basePct, ds.DatasetID, fmt.Sprintf("[%d/%d] 正在入库与评测：%s", i+1, len(suites), ds.DatasetName))

		outcome := s.runSingleBenchmarkSuite(
			ctx, httpClient, baseURL, authHeader, benchRoot, ds,
			mode, parserEngine, runLabel, limitCases,
			embID, embName, embBase, rrID, rrName, chatID, chatName,
			func(caseIdx, caseTotal int) {
				if caseTotal <= 0 {
					return
				}
				stepPct := basePct + int(float64(caseIdx)/float64(caseTotal)*(95.0/float64(len(suites))))
				if stepPct > 98 {
					stepPct = 98
				}
				updatePartial(stepPct, ds.DatasetID, fmt.Sprintf("[%d/%d] %s · 用例 %d/%d", i+1, len(suites), ds.DatasetID, caseIdx, caseTotal))
			},
		)
		results = append(results, outcome)
	}

	if ctx.Err() != nil {
		s.finishAsyncJob(jobID, map[string]any{"suites": results, "cancelled": true}, fmt.Errorf("批量评测已被中止"))
		return
	}

	var sumPass, sumR5, sumMRR float64
	okCnt := 0
	for _, r := range results {
		if r.Error == "" && r.TotalCases > 0 {
			sumPass += r.PassRate
			sumR5 += r.RecallAt5
			sumMRR += r.MRR
			okCnt++
		}
	}
	summary := map[string]any{
		"mode":          mode,
		"parser_engine": parserEngine,
		"run_label":     runLabel,
		"total_suites":  len(suites),
		"completed":     len(results),
		"succeeded":     okCnt,
		"suites":        results,
	}
	if okCnt > 0 {
		summary["avg_pass_rate"] = round2(sumPass / float64(okCnt))
		summary["avg_recall_at_5"] = round2(sumR5 / float64(okCnt))
		summary["avg_mrr"] = round2(sumMRR / float64(okCnt))
	}
	s.finishAsyncJob(jobID, summary, nil)
}

func benchHTTPJSON(ctx context.Context, client *http.Client, baseURL, authHeader, method, path string, body any) (int, map[string]any, error) {
	var bodyReader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, baseURL+path, bodyReader)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", authHeader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	if len(out) == 0 && len(raw) > 0 {
		out["raw"] = string(raw[:min(len(raw), 500)])
	}
	return resp.StatusCode, out, nil
}

func benchUploadFile(ctx context.Context, client *http.Client, baseURL, authHeader, kbID, filePath, filename string) (int, map[string]any, error) {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return 0, nil, err
	}
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	ctype := mime.TypeByExtension(filepath.Ext(filename))
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, strings.ReplaceAll(filename, `"`, `_`)))
	h.Set("Content-Type", ctype)
	pw, err := mw.CreatePart(h)
	if err != nil {
		return 0, nil, err
	}
	if _, err := pw.Write(data); err != nil {
		return 0, nil, err
	}
	_ = mw.Close()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/api/v1/knowledge-bases/"+kbID+"/upload", &buf)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", authHeader)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	return resp.StatusCode, out, nil
}

func resolveBenchModelStack(ctx context.Context, client *http.Client, baseURL, authHeader string) (embID, embName, embBase, rrID, rrName, chatID, chatName string) {
	st, res, err := benchHTTPJSON(ctx, client, baseURL, authHeader, http.MethodGet, "/api/v1/models", nil)
	if err != nil || st != http.StatusOK {
		return "", "unknown", "", "", "off", "", "unknown"
	}
	items, _ := res["items"].([]any)
	pick := func(mtype string) map[string]any {
		var best map[string]any
		bestOrder := 999999
		bestDef := false
		for _, raw := range items {
			m, _ := raw.(map[string]any)
			if m == nil {
				continue
			}
			mt, _ := m["model_type"].(string)
			en, _ := m["enabled"].(bool)
			if mt != mtype || !en {
				continue
			}
			isDef, _ := m["is_default"].(bool)
			so := 100
			if f, ok := m["sort_order"].(float64); ok {
				so = int(f)
			}
			if best == nil || (isDef && !bestDef) || (isDef == bestDef && so < bestOrder) {
				best = m
				bestDef = isDef
				bestOrder = so
			}
		}
		return best
	}
	strOf := func(m map[string]any, k, fb string) string {
		if m == nil {
			return fb
		}
		if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
		return fb
	}
	em := pick("embedding")
	rm := pick("rerank")
	cm := pick("chat")
	return strOf(em, "id", ""), strOf(em, "model_id", strOf(em, "name", "unknown")), strOf(em, "base_url", ""),
		strOf(rm, "id", ""), strOf(rm, "model_id", strOf(rm, "name", "off")),
		strOf(cm, "id", ""), strOf(cm, "model_id", strOf(cm, "name", "unknown"))
}

func (s *Server) runSingleBenchmarkSuite(
	ctx context.Context,
	client *http.Client,
	baseURL, authHeader, benchRoot string,
	ds benchmarkDatasetFile,
	mode, parserEngine, runLabel string,
	limitCases int,
	embID, embName, embBase, rrID, rrName, chatID, chatName string,
	onCaseProgress func(idx, total int),
) benchSuiteRunOutcome {
	outcome := benchSuiteRunOutcome{
		DatasetID:   ds.DatasetID,
		DatasetName: ds.DatasetName,
	}
	chunkSize := ds.ChunkSize
	if chunkSize <= 0 {
		chunkSize = 600
	}
	chunkOverlap := ds.ChunkOverlap
	if chunkOverlap <= 0 {
		chunkOverlap = 100
	}
	kbPayload := map[string]any{
		"name":               fmt.Sprintf("[BENCH] %s (%s) %s", ds.DatasetID, embName, uuid.NewString()[:5]),
		"description":        "Automated UI batch benchmark " + runLabel,
		"kb_type":            "document",
		"embedding_model_id": embID,
		"embedding_model":    embName,
		"rerank_model_id":    rrID,
		"llm_model_id":       chatID,
		"retrieval_mode":     "hybrid",
		"chunk_size":         chunkSize,
		"chunk_overlap":      chunkOverlap,
		"parser_engine_rules": []map[string]any{
			{"group": "pdf", "extensions": []string{"pdf"}, "engine": parserEngine},
			{"group": "office", "extensions": []string{"doc", "docx", "xls", "xlsx", "ppt", "pptx"}, "engine": "builtin"},
			{"group": "text", "extensions": []string{"md", "markdown", "txt", "csv", "tsv", "html"}, "engine": "simple"},
			{"group": "image", "extensions": []string{"png", "jpg", "jpeg", "webp"}, "engine": "builtin"},
		},
	}
	if len(ds.ChunkingConfig) > 0 {
		kbPayload["chunking_config"] = ds.ChunkingConfig
	}
	if len(ds.ImageProcessingConfig) > 0 {
		kbPayload["image_processing_config"] = ds.ImageProcessingConfig
	}

	st, kbRes, err := benchHTTPJSON(ctx, client, baseURL, authHeader, http.MethodPost, "/api/v1/knowledge-bases", kbPayload)
	if err != nil || (st != http.StatusOK && st != http.StatusCreated) {
		outcome.Error = fmt.Sprintf("创建临时知识库失败 (%d): %v", st, err)
		return outcome
	}
	kbID, _ := kbRes["id"].(string)
	if kbID == "" {
		outcome.Error = "临时知识库未返回 ID"
		return outcome
	}
	defer func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cleanCancel()
		_, _, _ = benchHTTPJSON(cleanCtx, client, baseURL, authHeader, http.MethodDelete, "/api/v1/knowledge-bases/"+kbID, nil)
	}()

	tIngest := time.Now()
	var ingestMu sync.Mutex
	docsOK, docsFailed, totalChunks := 0, 0, 0
	var pdfDocs, textDocs []benchmarkDatasetDoc
	for _, doc := range ds.Documents {
		if strings.TrimSpace(doc.FilePath) != "" {
			pdfDocs = append(pdfDocs, doc)
		} else {
			textDocs = append(textDocs, doc)
		}
	}
	for _, doc := range pdfDocs {
		if ctx.Err() != nil {
			outcome.Error = "任务已中止"
			return outcome
		}
		fp := filepath.Join(benchRoot, filepath.Clean(doc.FilePath))
		fname := firstNonEmptyLocal(doc.Filename, filepath.Base(fp))
		stU, uRes, uErr := benchUploadFile(ctx, client, baseURL, authHeader, kbID, fp, fname)
		if uErr == nil && (stU == http.StatusOK || stU == http.StatusCreated) {
			docsOK++
			if cc, ok := uRes["chunk_count"].(float64); ok {
				totalChunks += int(cc)
			}
		} else {
			docsFailed++
		}
	}
	if len(textDocs) > 0 {
		workers := 6
		if len(textDocs) < workers {
			workers = len(textDocs)
		}
		jobs := make(chan benchmarkDatasetDoc, len(textDocs))
		for _, d := range textDocs {
			jobs <- d
		}
		close(jobs)
		var wg sync.WaitGroup
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for doc := range jobs {
					if ctx.Err() != nil {
						return
					}
					stU, uRes, uErr := benchHTTPJSON(ctx, client, baseURL, authHeader, http.MethodPost, "/api/v1/knowledge-bases/"+kbID+"/documents", map[string]any{
						"filename": doc.Filename,
						"content":  doc.Content,
					})
					ingestMu.Lock()
					if uErr == nil && (stU == http.StatusOK || stU == http.StatusCreated) {
						docsOK++
						if cc, ok := uRes["chunk_count"].(float64); ok {
							totalChunks += int(cc)
						}
					} else {
						docsFailed++
					}
					ingestMu.Unlock()
				}
			}()
		}
		wg.Wait()
		if ctx.Err() != nil {
			outcome.Error = "任务已中止"
			return outcome
		}
	}
	ingestMs := time.Since(tIngest).Milliseconds()

	cases := ds.Cases
	if limitCases > 0 && limitCases < len(cases) {
		cases = cases[:limitCases]
	}

	caseResults := make([]map[string]any, 0, len(cases))
	latencies := make([]int64, 0, len(cases))
	recallHits, answerableTotal, answerHits, citationHits, passedTotal, refusalTotal, refusalOK := 0, 0, 0, 0, 0, 0, 0
	mrrSum := 0.0
	rerankMode := "auto"
	if rrID == "" || rrName == "off" {
		rerankMode = "off"
	}

	type evalCaseResult struct {
		result      map[string]any
		latency     int64
		answerable  bool
		rank        int
		passed      bool
		answerHit   bool
		citationHit bool
		refusal     bool
		refusalOK   bool
	}
	evalOne := func(c benchmarkDatasetCase) evalCaseResult {
		answerable := true
		if c.Answerable != nil {
			answerable = *c.Answerable
		}

		tQ := time.Now()
		stS, sRes, _ := benchHTTPJSON(ctx, client, baseURL, authHeader, http.MethodPost, "/api/v1/knowledge-bases/search", map[string]any{
			"query":          c.Query,
			"kb_ids":         []string{kbID},
			"top_k":          5,
			"retrieval_mode": "hybrid",
			"rerank_mode":    rerankMode,
			"use_rerank":     rerankMode != "off",
		})
		qMs := time.Since(tQ).Milliseconds()

		var searchItems []map[string]any
		if stS == http.StatusOK {
			if rawItems, ok := sRes["items"].([]any); ok {
				for _, ri := range rawItems {
					if m, ok := ri.(map[string]any); ok {
						searchItems = append(searchItems, m)
					}
				}
			}
		}

		rank := 0
		for ri, it := range searchItems {
			content, _ := it["content"].(string)
			docOK := benchMatchGoldDoc(it, c.GoldDocs)
			ansInChunk := len(c.ExpectedAnswers) > 0 && benchMatchExpectedAnswer(c.ExpectedAnswers, content)
			if docOK && (len(c.ExpectedAnswers) == 0 || ansInChunk || len(c.GoldDocs) > 0) {
				if ds.Category == "complex_pdf_multimodal" && len(c.ExpectedAnswers) > 0 {
					if ansInChunk {
						rank = ri + 1
						break
					}
				} else {
					rank = ri + 1
					break
				}
			}
		}
		if rank == 0 && len(c.ExpectedAnswers) > 0 {
			for ri, it := range searchItems {
				content, _ := it["content"].(string)
				if benchMatchExpectedAnswer(c.ExpectedAnswers, content) {
					rank = ri + 1
					break
				}
			}
		}

		var topConcat strings.Builder
		for _, it := range searchItems {
			if content, ok := it["content"].(string); ok {
				topConcat.WriteString(content)
				topConcat.WriteByte('\n')
			}
		}
		chunkHasAnswer := len(c.ExpectedAnswers) > 0 && benchMatchExpectedAnswer(c.ExpectedAnswers, topConcat.String())

		reply := ""
		citsCnt := 0
		caseErr := ""
		totalLat := qMs
		citHit := false

		if mode == "e2e" {
			rText, rCits, rErr, rLat := benchStreamChat(ctx, client, baseURL, authHeader, kbID, c.Query, chatID, firstNonEmptyLocal(ds.Language, "zh"))
			reply = rText
			citsCnt = rCits
			caseErr = rErr
			totalLat = rLat
			if citsCnt > 0 {
				citHit = true
			}
		}

		passed := false
		ansHit := false
		isRefusal := !answerable
		refOK := false
		if answerable {
			if mode == "e2e" {
				if len(c.ExpectedAnswers) > 0 {
					if !benchIsLeadingRefusal(reply) && benchMatchExpectedAnswer(c.ExpectedAnswers, reply) {
						passed = true
						ansHit = true
					}
				} else if rank > 0 && strings.TrimSpace(reply) != "" {
					passed = true
					ansHit = true
				}
			} else {
				if rank > 0 && (len(c.ExpectedAnswers) == 0 || chunkHasAnswer || len(c.GoldDocs) > 0) {
					passed = true
				}
				if chunkHasAnswer {
					ansHit = true
				}
			}
		} else {
			if mode == "e2e" {
				if benchIsRefusalReply(reply) {
					passed = true
					refOK = true
					ansHit = true
				}
			} else {
				passed = true
				refOK = true
			}
		}

		top1Doc := ""
		top1Score := 0.0
		if len(searchItems) > 0 {
			for _, k := range []string{"title", "filename", "doc_title"} {
				if v, ok := searchItems[0][k].(string); ok && v != "" {
					top1Doc = v
					break
				}
			}
			if sc, ok := searchItems[0]["score"].(float64); ok {
				top1Score = round2(sc*100) / 100
			}
		}
		replyPreview := reply
		if len([]rune(replyPreview)) > 260 {
			replyPreview = string([]rune(replyPreview)[:260])
		}
		return evalCaseResult{
			result: map[string]any{
				"id":               c.ID,
				"query":            c.Query,
				"answerable":       answerable,
				"gold_docs":        c.GoldDocs,
				"expected":         c.ExpectedAnswers,
				"rank":             rank,
				"chunk_has_answer": chunkHasAnswer,
				"top1_doc":         top1Doc,
				"top1_score":       top1Score,
				"citations":        citsCnt,
				"passed":           passed,
				"latency_ms":       totalLat,
				"reply_preview":    replyPreview,
				"error":            caseErr,
			},
			latency:     totalLat,
			answerable:  answerable,
			rank:        rank,
			passed:      passed,
			answerHit:   ansHit,
			citationHit: citHit,
			refusal:     isRefusal,
			refusalOK:   refOK,
		}
	}

	rawResults := make([]evalCaseResult, len(cases))
	if mode == "retrieval" && len(cases) > 1 {
		// 4-way bounded concurrent retrieval accelerates XL Web UI batch runs ~3.5x while preserving case order.
		workers := 4
		if len(cases) < workers {
			workers = len(cases)
		}
		caseIdxCh := make(chan int, len(cases))
		for i := range cases {
			caseIdxCh <- i
		}
		close(caseIdxCh)
		var doneMu sync.Mutex
		doneCnt := 0
		var evalWG sync.WaitGroup
		for w := 0; w < workers; w++ {
			evalWG.Add(1)
			go func() {
				defer evalWG.Done()
				for i := range caseIdxCh {
					if ctx.Err() != nil {
						return
					}
					rawResults[i] = evalOne(cases[i])
					doneMu.Lock()
					doneCnt++
					cur := doneCnt
					doneMu.Unlock()
					if onCaseProgress != nil {
						onCaseProgress(cur, len(cases))
					}
				}
			}()
		}
		evalWG.Wait()
		if ctx.Err() != nil {
			outcome.Error = "任务已中止"
			return outcome
		}
	} else {
		for idx, c := range cases {
			if ctx.Err() != nil {
				outcome.Error = "任务已中止"
				return outcome
			}
			if onCaseProgress != nil {
				onCaseProgress(idx+1, len(cases))
			}
			rawResults[idx] = evalOne(c)
		}
	}

	for _, r := range rawResults {
		if r.answerable {
			answerableTotal++
			if r.rank > 0 {
				recallHits++
				mrrSum += 1.0 / float64(r.rank)
			}
		}
		if r.refusal {
			refusalTotal++
			if r.refusalOK {
				refusalOK++
			}
		}
		if r.answerHit {
			answerHits++
		}
		if r.citationHit {
			citationHits++
		}
		if r.passed {
			passedTotal++
		}
		latencies = append(latencies, r.latency)
		caseResults = append(caseResults, r.result)
	}

	totalCases := len(cases)
	passRate := 0.0
	if totalCases > 0 {
		passRate = round2(float64(passedTotal) / float64(totalCases) * 100.0)
	}
	recallAt5 := 0.0
	mrr := 0.0
	if answerableTotal > 0 {
		recallAt5 = round2(float64(recallHits) / float64(answerableTotal) * 100.0)
		mrr = round2(mrrSum / float64(answerableTotal) * 100.0)
	}
	ansScore := 0.0
	citRate := 0.0
	if totalCases > 0 {
		ansScore = round2(float64(answerHits) / float64(totalCases) * 100.0)
		citRate = round2(float64(citationHits) / float64(totalCases) * 100.0)
	}
	avgLat := int64(0)
	if len(latencies) > 0 {
		var sum int64
		for _, v := range latencies {
			sum += v
		}
		avgLat = sum / int64(len(latencies))
	}
	p95Lat := benchPercentile(latencies, 95)

	recPayload := map[string]any{
		"dataset_id":         ds.DatasetID,
		"dataset_name":       ds.DatasetName,
		"category":           firstNonEmptyLocal(ds.Category, "rag"),
		"run_label":          runLabel,
		"git_commit":         "ui-runner",
		"embedding_model":    embName,
		"embedding_base_url": embBase,
		"rerank_model":       rrName,
		"chat_model":         chatName,
		"parser_engine":      parserEngine,
		"chunk_config": map[string]any{
			"chunk_size": chunkSize, "chunk_overlap": chunkOverlap, "top_k": 5, "retrieval_mode": "hybrid", "rerank_mode": rerankMode,
		},
		"status":         "completed",
		"total_cases":    totalCases,
		"passed_cases":   passedTotal,
		"pass_rate":      passRate,
		"recall_at_5":    recallAt5,
		"mrr":            mrr,
		"answer_score":   ansScore,
		"citation_rate":  citRate,
		"avg_latency_ms": avgLat,
		"p95_latency_ms": p95Lat,
		"ingest_ms":      ingestMs,
		"metrics": map[string]any{
			"mode":           mode,
			"docs_ok":        docsOK,
			"docs_failed":    docsFailed,
			"total_chunks":   totalChunks,
			"refusal_total":  refusalTotal,
			"refusal_passed": refusalOK,
		},
		"case_results": caseResults,
		"notes":        fmt.Sprintf("ui_batch mode=%s parser=%s", mode, parserEngine),
	}
	stSave, saveRes, _ := benchHTTPJSON(ctx, client, baseURL, authHeader, http.MethodPost, "/api/v1/benchmarks/runs", recPayload)
	if stSave == http.StatusCreated || stSave == http.StatusOK {
		outcome.RunID, _ = saveRes["id"].(string)
	}
	outcome.PassedCases = passedTotal
	outcome.TotalCases = totalCases
	outcome.PassRate = passRate
	outcome.RecallAt5 = recallAt5
	outcome.MRR = mrr
	outcome.AvgLatMs = avgLat
	return outcome
}

func benchStreamChat(ctx context.Context, client *http.Client, baseURL, authHeader, kbID, query, modelID, lang string) (string, int, string, int64) {
	var prompt string
	if strings.HasPrefix(strings.ToLower(lang), "en") {
		prompt = "Answer the following question strictly based on the attached knowledge base documents and cite sources. " +
			"Keep key entity names, formulas, and numeric values verbatim from the document. " +
			"If the knowledge base does not contain sufficient information, explicitly reply: \"Not found in the knowledge base\".\n\n" +
			"Question: " + query
	} else {
		prompt = "请严格基于已关联的知识库文档回答以下问题，并在答案中引用出处，尽量保留原文关键专有名词、公式与精确数值；" +
			"如果知识库中没有足够信息，请明确回答「知识库中未找到相关信息」。\n\n" +
			"问题：" + query
	}

	for attempt := 0; attempt < 2; attempt++ {
		sessionID := "bench-" + uuid.NewString()[:10]
		payload := map[string]any{
			"session_id":        sessionID,
			"prompt":            prompt,
			"scoped_kb_ids":     []string{kbID},
			"enable_web_search": false,
		}
		if modelID != "" {
			payload["model_provider_id"] = modelID
		}
		rawBody, _ := json.Marshal(payload)
		t0 := time.Now()
		reqCtx, reqCancel := context.WithTimeout(ctx, 130*time.Second)
		req, reqErr := http.NewRequestWithContext(reqCtx, http.MethodPost, baseURL+"/api/v1/chat/stream", bytes.NewReader(rawBody))
		if reqErr != nil {
			reqCancel()
			return "", 0, "invalid chat stream url: " + reqErr.Error(), time.Since(t0).Milliseconds()
		}
		req.Header.Set("Authorization", authHeader)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "text/event-stream")

		var msgs []string
		var errs []string
		citsCnt := 0
		resp, err := client.Do(req)
		if err != nil {
			errs = append(errs, err.Error())
		} else {
			scanner := bufio.NewScanner(resp.Body)
			scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
			for scanner.Scan() {
				line := strings.TrimSpace(scanner.Text())
				if !strings.HasPrefix(line, "data:") {
					continue
				}
				ds := strings.TrimSpace(line[5:])
				if ds == "" || ds == "[DONE]" {
					continue
				}
				var ev map[string]any
				if json.Unmarshal([]byte(ds), &ev) != nil {
					continue
				}
				et, _ := ev["type"].(string)
				if et == "" {
					et, _ = ev["event"].(string)
				}
				meta, _ := ev["metadata"].(map[string]any)
				if meta == nil {
					meta, _ = ev["meta"].(map[string]any)
				}
				switch et {
				case "message":
					if cStr, ok := ev["content"].(string); ok {
						msgs = append(msgs, cStr)
					}
					if meta != nil {
						if cList, ok := meta["citations"].([]any); ok && len(cList) > citsCnt {
							citsCnt = len(cList)
						}
					}
				case "error":
					if cStr, ok := ev["content"].(string); ok && cStr != "" {
						errs = append(errs, cStr)
					}
				}
			}
			_ = resp.Body.Close()
		}
		reqCancel()

		// Always clean up temp bench session
		delCtx, delCancel := context.WithTimeout(context.Background(), 10*time.Second)
		_, _, _ = benchHTTPJSON(delCtx, client, baseURL, authHeader, http.MethodDelete, "/api/v1/sessions/"+sessionID, nil)
		delCancel()

		reply := strings.TrimSpace(strings.Join(msgs, "\n"))
		lat := time.Since(t0).Milliseconds()
		errStr := strings.Join(errs, "; ")
		if rs := []rune(errStr); len(rs) > 240 {
			errStr = string(rs[:240])
		}
		if reply != "" || attempt == 1 || ctx.Err() != nil {
			return reply, citsCnt, errStr, lat
		}
		select {
		case <-ctx.Done():
			return reply, citsCnt, errStr, lat
		case <-time.After(2 * time.Second):
		}
	}
	return "", 0, "", 0
}

func benchNormText(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || (r >= 0x4e00 && r <= 0x9fff) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func benchIsLeadingRefusal(text string) bool {
	trimmed := strings.TrimSpace(text)
	runes := []rune(trimmed)
	if len(runes) > 160 {
		runes = runes[:160]
	}
	head := strings.ToLower(string(runes))
	if strings.Contains(head, "was not the case") || strings.Contains(head, "is not the case") {
		return false
	}
	patterns := []string{
		"not found in the knowledge base",
		"does not contain",
		"does not explicitly state",
		"does not state",
		"does not specify",
		"does not mention",
		"does not support this premise",
		"does not support the premise",
		"premise is not supported",
		"not mentioned in the knowledge base",
		"cannot be answered from the knowledge base",
		"知识库中未找到",
		"知识库中没有找到",
		"未在知识库中找到",
		"未明确说明",
		"无法从知识库中回答",
		"不支持该前提",
		"与原文口径不符",
	}
	for _, p := range patterns {
		if strings.Contains(head, p) {
			return true
		}
	}
	return false
}

func benchIsRefusalReply(text string) bool {
	low := strings.ToLower(text)
	patterns := []string{
		"未找到", "没有找到", "未提及", "没有提及", "未包含", "无法回答", "无法确定",
		"未提供", "没有相关信息", "不足以回答", "不存在", "未说明", "无相关记录", "未涉及", "未讨论", "不支持该前提", "与原文口径不符",
		"not mentioned", "cannot be answered", "no information", "not found", "does not mention",
		"does not discuss", "does not cover", "does not include", "does not contain", "does not support", "not supported by", "not discussed", "no data on",
		"cannot determine", "unanswerable", "not provided", "insufficient information",
	}
	for _, p := range patterns {
		if strings.Contains(low, p) {
			return true
		}
	}
	return false
}

func benchMatchExpectedAnswer(expected []string, text string) bool {
	if len(expected) == 0 || strings.TrimSpace(text) == "" {
		return false
	}
	low := strings.ToLower(text)
	normPred := benchNormText(text)
	for _, rawExp := range expected {
		e := strings.TrimSpace(rawExp)
		if e == "" {
			continue
		}
		isShortASCIIAlpha := len(e) <= 5
		if isShortASCIIAlpha {
			for _, r := range e {
				if r > unicode.MaxASCII || !unicode.IsLetter(r) {
					isShortASCIIAlpha = false
					break
				}
			}
		}
		if isShortASCIIAlpha {
			re := regexp.MustCompile(`\b` + regexp.QuoteMeta(strings.ToLower(e)) + `\b`)
			if re.MatchString(low) {
				return true
			}
			continue
		}
		if strings.Contains(low, strings.ToLower(e)) {
			return true
		}
		ne := benchNormText(e)
		if len(ne) >= 2 && strings.Contains(normPred, ne) {
			return true
		}
		numsE := benchNumRe.FindAllString(e, -1)
		numsP := benchNumRe.FindAllString(text, -1)
		if len(numsE) > 0 && len(numsP) > 0 && len(e) <= 32 {
			te, err1 := strconv.ParseFloat(strings.ReplaceAll(numsE[0], ",", ""), 64)
			if err1 == nil {
				for _, np := range numsP {
					tp, err2 := strconv.ParseFloat(strings.ReplaceAll(np, ",", ""), 64)
					if err2 != nil {
						continue
					}
					if math.Abs(te) < 1e-6 {
						if math.Abs(tp) < 1e-3 {
							return true
						}
					} else {
						for _, mult := range []float64{1.0, 100.0, 0.01, 1000.0, 0.001} {
							target := te * mult
							denom := math.Abs(target)
							if denom < 1e-6 {
								denom = 1e-6
							}
							if math.Abs(tp-target)/denom <= 0.025 {
								return true
							}
						}
					}
				}
			}
		}
	}
	return false
}

func benchMatchGoldDoc(item map[string]any, goldDocs []string) bool {
	if len(goldDocs) == 0 {
		return true
	}
	fname := ""
	for _, k := range []string{"title", "filename", "doc_title", "source"} {
		if v, ok := item[k].(string); ok && v != "" {
			fname = strings.ToLower(v)
			break
		}
	}
	header := ""
	for _, k := range []string{"heading_path", "context_header"} {
		if v, ok := item[k].(string); ok && v != "" {
			header = strings.ToLower(v)
			break
		}
	}
	content, _ := item["content"].(string)
	contentHead := strings.ToLower(content)
	if rs := []rune(contentHead); len(rs) > 200 {
		contentHead = string(rs[:200])
	}
	for _, gd := range goldDocs {
		g := strings.ToLower(gd)
		stem := strings.TrimSuffix(filepath.Base(g), filepath.Ext(g))
		if strings.Contains(fname, g) || strings.Contains(fname, stem) ||
			strings.Contains(header, g) || strings.Contains(header, stem) {
			return true
		}
		if strings.HasSuffix(g, ".md") && strings.Contains(contentHead, stem) {
			return true
		}
	}
	return false
}

func benchPercentile(vals []int64, p float64) int64 {
	if len(vals) == 0 {
		return 0
	}
	cp := append([]int64(nil), vals...)
	sort.Slice(cp, func(i, j int) bool { return cp[i] < cp[j] })
	idx := int(math.Round((p / 100.0) * float64(len(cp)-1)))
	if idx < 0 {
		idx = 0
	}
	if idx >= len(cp) {
		idx = len(cp) - 1
	}
	return cp[idx]
}
