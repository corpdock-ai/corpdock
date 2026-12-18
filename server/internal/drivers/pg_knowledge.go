package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// RAGPluginSettings persists global Rerank API & external RAGFlow server configurations (keys AES-encrypted).
type RAGPluginSettings struct {
	RerankEnabled          bool   `json:"rerank_enabled"`
	RerankBaseURL          string `json:"rerank_base_url"`
	RerankModel            string `json:"rerank_model"`
	RerankAPIKeyEncrypted  string `json:"rerank_api_key_encrypted,omitempty"`
	RAGFlowEnabled         bool   `json:"ragflow_enabled"`
	RAGFlowBaseURL         string `json:"ragflow_base_url"`
	RAGFlowAPIKeyEncrypted string `json:"ragflow_api_key_encrypted,omitempty"`
	RAGFlowDefaultDataset  string `json:"ragflow_default_dataset_id"`
}

// AdvancedSearchRequest supports WeKnora-grade retrieval tuning & diagnostics.
type AdvancedSearchRequest struct {
	Query               string   `json:"query"`
	OriginalQuery       string   `json:"original_query,omitempty"`
	DeptID              string   `json:"dept_id,omitempty"`
	UserDeptIDs         []string `json:"user_dept_ids"`
	KBIDs               []string `json:"kb_ids"`
	DocIDs              []string `json:"doc_ids,omitempty"`
	Tags                []string `json:"tags,omitempty"`
	NeighborWindow      int      `json:"neighbor_window,omitempty"`
	RetrievalMode       string   `json:"retrieval_mode"` // hybrid | vector | keyword
	TopK                int      `json:"top_k"`
	VectorWeight        float64  `json:"vector_weight"`
	KeywordWeight       float64  `json:"keyword_weight"`
	SimilarityThreshold float64  `json:"similarity_threshold"`
	UseMMR              *bool    `json:"use_mmr"`
	MMRLambda           float64  `json:"mmr_lambda"`
	UseRerank           *bool    `json:"use_rerank"`
	RerankMode          string   `json:"rerank_mode,omitempty"` // auto | remote | llm | local | off
	UseHyDE             *bool    `json:"use_hyde,omitempty"`
	EnableHyDE          *bool    `json:"enable_hyde,omitempty"`
	UseGraph            *bool    `json:"use_graph,omitempty"`
	FAQBoost            float64  `json:"faq_score_boost"`
}

type AdvancedSearchResponse struct {
	Items        []RankedHit     `json:"items"`
	EngineUsed   string          `json:"engine_used"`
	Reranked     bool            `json:"reranked"`
	RerankDriver string          `json:"rerank_driver,omitempty"`
	HyDEUsed     bool            `json:"hyde_used,omitempty"`
	MMREnabled   bool            `json:"mmr_enabled"`
	GraphUsed    bool            `json:"graph_used,omitempty"`
	GraphPaths   []GraphPathEdge `json:"graph_paths,omitempty"`
	GraphSummary string          `json:"graph_summary,omitempty"`
	LatencyMs    int64           `json:"latency_ms"`
}

type DocSummaryItem struct {
	ID         string    `json:"id"`
	KBID       string    `json:"kb_id"`
	KBName     string    `json:"kb_name"`
	Filename   string    `json:"filename"`
	DocType    string    `json:"doc_type"`
	ParserUsed string    `json:"parser_used"`
	ChunkCount int       `json:"chunk_count"`
	CharCount  int       `json:"char_count"`
	Summary    string    `json:"summary"`
	Headings   []string  `json:"headings"`
	Status     string    `json:"status"`
	CreatedAt  time.Time `json:"created_at"`
}

// PGKnowledgeEngine implements core.KnowledgeEngine using PostgreSQL 17 (pgvector + pg_trgm Chinese hybrid)
// with RRF fusion, WeKnora-style MMR diversity, FAQ priority boost, pluggable external Reranker,
// and hot-swappable RAGFlow REST delegation when enabled in Module Space.
type PGKnowledgeEngine struct {
	store     *db.Store
	vault     *crypto.Vault
	embedding core.EmbeddingProvider
}

func NewPGKnowledgeEngine(store *db.Store, emb core.EmbeddingProvider) *PGKnowledgeEngine {
	return &PGKnowledgeEngine{store: store, embedding: emb}
}

func (p *PGKnowledgeEngine) WithVault(v *crypto.Vault) *PGKnowledgeEngine {
	p.vault = v
	return p
}

func (p *PGKnowledgeEngine) Name() string {
	return "pgvector+pg_trgm (Hybrid RRF/MMR + Pluggable Rerank/RAGFlow)"
}

func (p *PGKnowledgeEngine) LoadRAGPluginSettings(ctx context.Context) RAGPluginSettings {
	def := RAGPluginSettings{
		RerankBaseURL:  "https://api.siliconflow.cn/v1/rerank",
		RerankModel:    "BAAI/bge-reranker-v2-m3",
		RAGFlowBaseURL: "http://127.0.0.1:9380",
	}
	if p == nil || p.store == nil {
		return def
	}
	var raw json.RawMessage
	if err := p.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='rag_plugins'`).Scan(&raw); err == nil {
		_ = json.Unmarshal(raw, &def)
	}
	return def
}

func (p *PGKnowledgeEngine) isRAGFlowModuleActive(ctx context.Context) bool {
	if p == nil || p.store == nil {
		return false
	}
	var active string
	_ = p.store.Pool.QueryRow(ctx, `SELECT COALESCE(value->'knowledge_engine'->>'active','pgvector') FROM system_settings WHERE key='pluggable_modules'`).Scan(&active)
	return active == "ragflow"
}

// resolveEmbedding builds an active EmbeddingProvider:
//  1. Explicit configured env EmbeddingProvider
//  2. Active 'embedding' model in model_providers (with own API key)
//  3. Active 'chat' default model in model_providers (fallback using text-embedding-3-small @ 1024d)
func (p *PGKnowledgeEngine) resolveEmbedding(ctx context.Context) core.EmbeddingProvider {
	if oe, ok := p.embedding.(*OpenAICompatEmbedding); ok && oe != nil && oe.APIKey != "" && oe.BaseURL != "" {
		return oe
	}
	if p.store != nil && p.vault != nil {
		// Prefer dedicated enabled embedding model with API key first
		var baseURL, encKey, modelID string
		var dims int
		err := p.store.Pool.QueryRow(ctx, `
			SELECT base_url, api_key_encrypted, model_id, COALESCE(NULLIF(dimensions,0),1024)
			FROM model_providers
			WHERE enabled=TRUE AND model_type='embedding' AND api_key_encrypted <> ''
			ORDER BY is_default DESC, sort_order ASC, created_at ASC LIMIT 1
		`).Scan(&baseURL, &encKey, &modelID, &dims)
		if err == nil && encKey != "" {
			if dec, err := p.vault.Decrypt(encKey); err == nil && dec != "" {
				return &OpenAICompatEmbedding{
					BaseURL: baseURL,
					APIKey:  dec,
					Model:   modelID,
					Dims:    dims,
				}
			}
		}
		// Fallback to default enabled chat provider key using text-embedding-3-small @ 1024 dims
		err = p.store.Pool.QueryRow(ctx, `
			SELECT base_url, api_key_encrypted FROM model_providers
			WHERE enabled=TRUE AND model_type='chat' AND api_key_encrypted <> ''
			ORDER BY is_default DESC, sort_order ASC, created_at DESC LIMIT 1
		`).Scan(&baseURL, &encKey)
		if err == nil && encKey != "" {
			if dec, err := p.vault.Decrypt(encKey); err == nil && dec != "" {
				return &OpenAICompatEmbedding{
					BaseURL: baseURL,
					APIKey:  dec,
					Model:   "text-embedding-3-small",
					Dims:    1024,
				}
			}
		}
	}
	return p.embedding
}

// IndexMarkdown satisfies core.KnowledgeEngine and delegates to the v2.0 multi-strategy/parent-child indexer.
func (p *PGKnowledgeEngine) IndexMarkdown(ctx context.Context, kbID string, docID string, markdown string, deptIDs []string) error {
	filename := docID
	_ = p.store.Pool.QueryRow(ctx, `SELECT filename FROM kb_documents WHERE id=$1`, docID).Scan(&filename)
	_, err := p.IndexDocumentV2(ctx, kbID, docID, filename, markdown, nil)
	return err
}

// IndexStructured chunks Markdown with #/## heading breadcrumbs + overlap, extracts TOC/summary, and embeds 1024d pgvector.
func (p *PGKnowledgeEngine) IndexStructured(ctx context.Context, kbID, docID, filename, markdown string, chunkSize, chunkOverlap int) error {
	chunks, headings, summary := ChunkMarkdownHeaderAware(filename, markdown, chunkSize, chunkOverlap)
	if len(chunks) == 0 {
		return nil
	}

	texts := make([]string, len(chunks))
	for i, c := range chunks {
		texts[i] = c.Content
	}
	kbCfg := p.LoadKBConfig(ctx, kbID)
	vecMap := map[int][]float32{}
	if emb := p.resolveEmbeddingForKB(ctx, kbCfg); emb != nil {
		vecMap, _ = embedBatchedSafe(ctx, emb, texts, 24)
	}

	batch := &pgx.Batch{}
	for i, c := range chunks {
		chunkID := "chk-" + uuid.NewString()[:12]
		metaJSON, _ := json.Marshal(c.Metadata)
		if vec, ok := vecMap[i]; ok && len(vec) == 1024 {
			batch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7::vector,$8::jsonb,TRUE)
			`, chunkID, kbID, docID, i, c.HeadingPath, c.Content, formatVector(vec), string(metaJSON))
		} else {
			batch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,TRUE)
			`, chunkID, kbID, docID, i, c.HeadingPath, c.Content, string(metaJSON))
		}
	}
	br := p.store.Pool.SendBatch(ctx, batch)
	for range chunks {
		if _, err := br.Exec(); err != nil {
			_ = br.Close()
			return err
		}
	}
	if err := br.Close(); err != nil {
		return err
	}

	if headings == nil {
		headings = []string{}
	}
	headingsJSON, _ := json.Marshal(headings)
	_, err := p.store.Pool.Exec(ctx, `
		UPDATE kb_documents
		SET chunk_count=$1, status='indexed', summary=$2, headings=$3::jsonb, char_count=$4
		WHERE id=$5
	`, len(chunks), summary, string(headingsJSON), len([]rune(markdown)), docID)
	return err
}

// ImportFAQ ingests structured Q&A pairs as high-priority FAQ chunks with 1024d pgvector embeddings.
func (p *PGKnowledgeEngine) ImportFAQ(ctx context.Context, kbID, filename string, pairs []FAQPair) (string, int, error) {
	if len(pairs) == 0 {
		return "", 0, fmt.Errorf("未解析到有效的 FAQ 问答对")
	}
	if filename == "" {
		filename = fmt.Sprintf("FAQ导入-%s.csv", time.Now().Format("0102-1504"))
	}
	docID := "doc-faq-" + uuid.NewString()[:8]

	var rawMD strings.Builder
	headings := make([]string, 0, min(20, len(pairs)))
	texts := make([]string, len(pairs))
	for i, pr := range pairs {
		content := fmt.Sprintf("【FAQ 问】%s\n【FAQ 答】%s", pr.Question, pr.Answer)
		texts[i] = content
		fmt.Fprintf(&rawMD, "Q: %s\nA: %s\n\n", pr.Question, pr.Answer)
		if i < 20 {
			headings = append(headings, pr.Question)
		}
	}
	summary := fmt.Sprintf("共导入 %d 条结构化企业 FAQ 问答（含：%s）。", len(pairs), strings.Join(headings[:min(3, len(headings))], "、"))
	headingsJSON, _ := json.Marshal(headings)

	_, err := p.store.Pool.Exec(ctx, `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, chunk_count, status, doc_type, summary, headings, char_count)
		VALUES ($1,$2,$3,$4,'faq-import',$5,'indexing','faq',$6,$7::jsonb,$8)
	`, docID, kbID, filename, rawMD.String(), len(pairs), summary, string(headingsJSON), len([]rune(rawMD.String())))
	if err != nil {
		return "", 0, err
	}

	kbCfg := p.LoadKBConfig(ctx, kbID)
	vecMap := map[int][]float32{}
	if emb := p.resolveEmbeddingForKB(ctx, kbCfg); emb != nil {
		vecMap, _ = embedBatchedSafe(ctx, emb, texts, 24)
	}

	faqBatch := &pgx.Batch{}
	for i, pr := range pairs {
		chunkID := "chk-" + uuid.NewString()[:12]
		metaJSON, _ := json.Marshal(map[string]any{
			"doc_type": "faq",
			"question": pr.Question,
			"answer":   pr.Answer,
			"category": pr.Category,
		})
		hp := "FAQ: " + pr.Question
		if vec, ok := vecMap[i]; ok && len(vec) == 1024 {
			faqBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7::vector,$8::jsonb,TRUE)
			`, chunkID, kbID, docID, i, hp, texts[i], formatVector(vec), string(metaJSON))
		} else {
			faqBatch.Queue(`
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,TRUE)
			`, chunkID, kbID, docID, i, hp, texts[i], string(metaJSON))
		}
	}
	faqBR := p.store.Pool.SendBatch(ctx, faqBatch)
	for i := range pairs {
		if _, err = faqBR.Exec(); err != nil {
			_ = faqBR.Close()
			return docID, i, err
		}
	}
	if err = faqBR.Close(); err != nil {
		return docID, len(pairs), err
	}
	_, _ = p.store.Pool.Exec(ctx, `UPDATE kb_documents SET status='indexed' WHERE id=$1`, docID)
	return docID, len(pairs), nil
}

// UpdateChunkContent edits a chunk's text/enabled state and automatically recomputes its 1024d pgvector embedding.
func (p *PGKnowledgeEngine) UpdateChunkContent(ctx context.Context, chunkID, content string, enabled bool) error {
	if strings.TrimSpace(content) == "" {
		_, err := p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET enabled=$2 WHERE id=$1`, chunkID, enabled)
		return err
	}
	var chunkKBID string
	_ = p.store.Pool.QueryRow(ctx, `SELECT COALESCE(kb_id,'') FROM kb_chunks WHERE id=$1`, chunkID).Scan(&chunkKBID)
	var emb core.EmbeddingProvider
	if chunkKBID != "" {
		emb = p.resolveEmbeddingForKB(ctx, p.LoadKBConfig(ctx, chunkKBID))
	} else {
		emb = p.resolveEmbedding(ctx)
	}
	if emb != nil {
		if vecs, err := emb.Embed(ctx, []string{content}); err == nil && len(vecs) == 1 && len(vecs[0]) == 1024 {
			_, err := p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET content=$2, enabled=$3, embedding=$4::vector WHERE id=$1`,
				chunkID, content, enabled, formatVector(vecs[0]))
			return err
		}
	}
	_, err := p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET content=$2, enabled=$3 WHERE id=$1`, chunkID, content, enabled)
	return err
}

// ReindexKB computes real 1024d pgvector embeddings for all chunks in a KB (or all KBs if kbID == "").
func (p *PGKnowledgeEngine) ReindexKB(ctx context.Context, kbID string) (int, error) {
	var emb core.EmbeddingProvider
	if kbID != "" {
		kbCfg := p.LoadKBConfig(ctx, kbID)
		emb = p.resolveEmbeddingForKB(ctx, kbCfg)
	} else {
		emb = p.resolveEmbedding(ctx)
	}
	if emb == nil {
		return 0, fmt.Errorf("未配置可用的 Embedding API Key")
	}
	q := `SELECT id, content FROM kb_chunks WHERE enabled=TRUE AND COALESCE(chunk_type,'text') <> 'parent' AND NOT (COALESCE(chunk_type,'text')='image' AND content LIKE '%开启视觉 VLM 模型后可自动解析%')`
	var args []any
	if kbID != "" {
		q += ` AND kb_id=$1`
		args = append(args, kbID)
	}
	rows, err := p.store.Pool.Query(ctx, q, args...)
	if err != nil {
		return 0, err
	}
	defer rows.Close()

	var ids, texts []string
	for rows.Next() {
		var id, content string
		if rows.Scan(&id, &content) == nil {
			ids = append(ids, id)
			texts = append(texts, content)
		}
	}
	if len(ids) == 0 {
		return 0, nil
	}
	vecMap, embedErr := embedBatchedSafe(ctx, emb, texts, 24)
	updated := 0
	for i, id := range ids {
		if vec, ok := vecMap[i]; ok && len(vec) == 1024 {
			if tag, err := p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET embedding=$2::vector WHERE id=$1 AND content=$3`, id, formatVector(vec), texts[i]); err == nil && tag.RowsAffected() == 1 {
				updated++
			}
		}
	}
	if updated > 0 {
		modelName := ""
		if oe, ok := emb.(*OpenAICompatEmbedding); ok && oe != nil && oe.Model != "" {
			modelName = oe.Model
		}
		if modelName != "" {
			if kbID != "" {
				_, _ = p.store.Pool.Exec(ctx, `UPDATE knowledge_bases SET embedding_model=$2, embedding_dimensions=1024, updated_at=NOW() WHERE id=$1`, kbID, modelName)
			} else {
				_, _ = p.store.Pool.Exec(ctx, `UPDATE knowledge_bases SET embedding_model=$1, embedding_dimensions=1024, updated_at=NOW() WHERE COALESCE(embedding_model_id,'')=''`, modelName)
			}
		}
	}
	if updated == 0 && embedErr != nil {
		return 0, embedErr
	}
	return updated, nil
}

// ListDocumentsScoped returns authorized documents (department RBAC ∩ Agent kb_ids) for kb_list_docs & UI.
func (p *PGKnowledgeEngine) ListDocumentsScoped(ctx context.Context, userDeptIDs, allowedKBIDs []string) ([]DocSummaryItem, error) {
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}
	q := `
		SELECT d.id, d.kb_id, kb.name, d.filename, COALESCE(d.doc_type,'document'),
		       d.parser_used, d.chunk_count, COALESCE(d.char_count, length(d.raw_markdown)),
		       COALESCE(d.summary,''), COALESCE(d.headings,'[]'::jsonb), d.status, d.created_at
		FROM kb_documents d
		JOIN knowledge_bases kb ON kb.id = d.kb_id
		WHERE kb.allowed_dept_ids && $1::text[]
	`
	args := []any{userDeptIDs}
	if len(allowedKBIDs) > 0 {
		q += ` AND kb.id = ANY($2::text[])`
		args = append(args, allowedKBIDs)
	}
	q += ` ORDER BY d.created_at DESC LIMIT 100`

	rows, err := p.store.Pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]DocSummaryItem, 0)
	for rows.Next() {
		var it DocSummaryItem
		var hRaw json.RawMessage
		if rows.Scan(&it.ID, &it.KBID, &it.KBName, &it.Filename, &it.DocType, &it.ParserUsed, &it.ChunkCount, &it.CharCount, &it.Summary, &hRaw, &it.Status, &it.CreatedAt) == nil {
			_ = json.Unmarshal(hRaw, &it.Headings)
			if it.Headings == nil {
				it.Headings = []string{}
			}
			items = append(items, it)
		}
	}
	return items, nil
}

// ReadDocumentScoped reads ordered chunks of a single authorized document (strict SQL dept RBAC + kb_ids guard!).
func (p *PGKnowledgeEngine) ReadDocumentScoped(ctx context.Context, docID string, userDeptIDs, allowedKBIDs []string, startChunk, maxChunks int) (filename string, totalChunks int, text string, err error) {
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}
	if startChunk < 0 {
		startChunk = 0
	}
	if maxChunks <= 0 || maxChunks > 20 {
		maxChunks = 8
	}

	// Verify authorization FIRST
	checkQ := `
		SELECT d.filename, d.chunk_count
		FROM kb_documents d
		JOIN knowledge_bases kb ON kb.id = d.kb_id
		WHERE d.id = $1 AND kb.allowed_dept_ids && $2::text[]
	`
	args := []any{docID, userDeptIDs}
	if len(allowedKBIDs) > 0 {
		checkQ += ` AND kb.id = ANY($3::text[])`
		args = append(args, allowedKBIDs)
	}
	if err = p.store.Pool.QueryRow(ctx, checkQ, args...).Scan(&filename, &totalChunks); err != nil {
		return "", 0, "", fmt.Errorf("无权访问该文档或文档不存在 (%s)", docID)
	}

	// In Parent-Child mode, avoid duplicating the entire document by reading parent containers + non-child chunks.
	hasParentChunks := false
	_ = p.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM kb_chunks WHERE doc_id=$1 AND enabled=TRUE AND chunk_type='parent')`, docID).Scan(&hasParentChunks)
	chunkQ := `
		SELECT chunk_index, COALESCE(heading_path,''), content
		FROM kb_chunks
		WHERE doc_id=$1 AND enabled=TRUE AND chunk_index >= $2
		ORDER BY chunk_index ASC LIMIT $3
	`
	if hasParentChunks {
		chunkQ = `
			SELECT chunk_index, COALESCE(heading_path,''), content
			FROM kb_chunks
			WHERE doc_id=$1 AND enabled=TRUE AND COALESCE(chunk_type,'text') <> 'child' AND chunk_index >= $2
			ORDER BY chunk_index ASC LIMIT $3
		`
	}
	rows, err := p.store.Pool.Query(ctx, chunkQ, docID, startChunk, maxChunks)
	if err != nil {
		return filename, totalChunks, "", err
	}
	defer rows.Close()

	var b strings.Builder
	for rows.Next() {
		var idx int
		var hp, content string
		if rows.Scan(&idx, &hp, &content) == nil {
			fmt.Fprintf(&b, "--- [Chunk #%d | %s] ---\n%s\n\n", idx, hp, content)
		}
	}
	return filename, totalChunks, strings.TrimSpace(b.String()), nil
}

// Search satisfies core.KnowledgeEngine.
func (p *PGKnowledgeEngine) Search(ctx context.Context, query string, userDeptIDs []string, topK int) ([]core.KnowledgeHit, error) {
	return p.SearchScoped(ctx, query, userDeptIDs, nil, topK)
}

// SearchScoped returns standard KnowledgeHits powered by AdvancedSearch (RRF + pg_trgm + pgvector + MMR + Rerank/RAGFlow).
func (p *PGKnowledgeEngine) SearchScoped(ctx context.Context, query string, userDeptIDs []string, allowedKBIDs []string, topK int) ([]core.KnowledgeHit, error) {
	resp, err := p.AdvancedSearch(ctx, AdvancedSearchRequest{
		Query:       query,
		UserDeptIDs: userDeptIDs,
		KBIDs:       allowedKBIDs,
		TopK:        topK,
	})
	if err != nil {
		return nil, err
	}
	out := make([]core.KnowledgeHit, 0, len(resp.Items))
	for _, it := range resp.Items {
		title := it.Title
		if it.HeadingPath != "" {
			title = fmt.Sprintf("%s § %s", it.Title, it.HeadingPath)
		}
		out = append(out, core.KnowledgeHit{
			DocumentID: it.DocumentID,
			Title:      title,
			Content:    it.Content,
			Score:      it.Score,
		})
	}
	return out, nil
}

// AdvancedSearch executes the full WeKnora-grade hybrid pipeline:
// Optional RAGFlow hot-route -> Leg 1 (pgvector cosine) + Leg 2 (pg_trgm Chinese + FTS) -> RRF -> FAQ Boost -> Optional External Rerank -> Threshold Degradation -> MMR Diversity!
func (p *PGKnowledgeEngine) AdvancedSearch(ctx context.Context, req AdvancedSearchRequest) (*AdvancedSearchResponse, error) {
	start := time.Now()
	if req.TopK <= 0 {
		req.TopK = 5
	}
	if len(req.UserDeptIDs) == 0 && req.DeptID != "" {
		req.UserDeptIDs = []string{req.DeptID}
	}
	if len(req.UserDeptIDs) == 0 {
		req.UserDeptIDs = []string{"dept-root"}
	}
	if req.RetrievalMode == "" {
		req.RetrievalMode = "hybrid"
	}
	if req.VectorWeight <= 0 && req.KeywordWeight <= 0 {
		req.VectorWeight, req.KeywordWeight = 0.65, 0.35
	}
	if req.SimilarityThreshold <= 0 {
		req.SimilarityThreshold = 0.16
	}
	if req.MMRLambda <= 0 {
		req.MMRLambda = 0.7
	}
	if req.FAQBoost <= 0 {
		req.FAQBoost = 1.25
	}
	useMMR := true
	if req.UseMMR != nil {
		useMMR = *req.UseMMR
	}

	plugCfg := p.LoadRAGPluginSettings(ctx)
	kbCfg := DefaultKBFullConfig()
	if len(req.KBIDs) == 1 {
		kbCfg = p.LoadKBConfig(ctx, req.KBIDs[0])
	}
	rerankMode := strings.TrimSpace(req.RerankMode)
	if rerankMode == "" {
		rerankMode = firstNonEmpty(kbCfg.Advanced.RerankMode, "auto")
	}
	if req.UseRerank != nil && !*req.UseRerank {
		rerankMode = "off"
	}
	if strings.EqualFold(rerankMode, "none") {
		rerankMode = "off"
	}
	wantHyDE := kbCfg.Advanced.EnableHyDE
	if req.UseHyDE != nil {
		wantHyDE = *req.UseHyDE
	} else if req.EnableHyDE != nil {
		wantHyDE = *req.EnableHyDE
	}
	hydeUsed := false

	// 0. Check if external RAGFlow plugin is enabled AND selected in Module Space
	if plugCfg.RAGFlowEnabled && p.isRAGFlowModuleActive(ctx) && p.vault != nil {
		apiKey, _ := p.vault.Decrypt(plugCfg.RAGFlowAPIKeyEncrypted)
		dsIDs := p.collectAuthorizedRAGFlowDatasets(ctx, req.UserDeptIDs, req.KBIDs, plugCfg.RAGFlowDefaultDataset)
		if apiKey != "" && len(dsIDs) > 0 {
			rfHits, err := NewRAGFlowClient(plugCfg.RAGFlowBaseURL, apiKey).Retrieve(ctx, req.Query, dsIDs, req.TopK, req.SimilarityThreshold)
			if err == nil && len(rfHits) > 0 {
				return &AdvancedSearchResponse{
					Items:      rfHits,
					EngineUsed: "ragflow-external",
					Reranked:   false,
					MMREnabled: false,
					LatencyMs:  time.Since(start).Milliseconds(),
				}, nil
			}
		}
	}

	q := strings.TrimSpace(req.Query)
	subQueries := decomposeCompoundQuery(q)
	candLimit := max(24, req.TopK*4)
	var vecHits, kwHits []RankedHit

	gcfg := p.LoadGraphPluginSettings(ctx)
	wantGraph := gcfg.GraphRAGAutoFuse
	if req.UseGraph != nil {
		wantGraph = *req.UseGraph
	}
	var graphRes *GraphQueryResult
	var graphErr error

	// Run Leg 1 (Embedding + HNSW pgvector), Leg 2 (pg_trgm + FTS + filename-stem), and optional 2-Hop GraphRAG concurrently
	// so PostgreSQL lexical & graph lookups overlap completely with upstream Embedding API latency!
	var legsWG sync.WaitGroup

	// Leg 1: pgvector 1024d Cosine Similarity via HNSW index (ORDER BY c.embedding <=> $1::vector ASC)
	if (req.RetrievalMode == "hybrid" || req.RetrievalMode == "vector") && q != "" {
		legsWG.Add(1)
		go func() {
			defer legsWG.Done()
			if emb := p.resolveEmbeddingForKB(ctx, kbCfg); emb != nil {
				embedQueries := make([]string, 0, 1+len(subQueries)+1)
				embedQueries = append(embedQueries, q)
				embedQueries = append(embedQueries, subQueries...)
				if wantHyDE {
					if hydeText, ok := p.GenerateHyDEPassage(ctx, q, kbCfg.LLMModelID); ok {
						embedQueries = append(embedQueries, hydeText)
						hydeUsed = true
					}
				}
				vecs, embErr := emb.Embed(ctx, embedQueries)
				if (embErr != nil || len(vecs) == 0) && len(embedQueries) > 1 {
					// Fallback to single primary query if compound batch hit transient upstream rejection
					vecs, embErr = emb.Embed(ctx, []string{q})
				}
				if embErr == nil && len(vecs) >= 1 && len(vecs[0]) == 1024 {
					rawLists := make([][]RankedHit, len(vecs))
					queryOneVec := func(idx int, qVec []float32) {
						if len(qVec) != 1024 {
							return
						}
						vecStr := formatVector(qVec)
						sqlV := `
							SELECT c.id, d.id, kb.id, kb.name, d.filename, COALESCE(c.heading_path,''), c.content,
							       COALESCE(d.doc_type,'document'), GREATEST(0, 1.0 - (c.embedding <=> $1::vector)) AS vscore
							FROM kb_chunks c
							JOIN kb_documents d ON d.id = c.doc_id
							JOIN knowledge_bases kb ON kb.id = c.kb_id
							WHERE c.enabled = TRUE AND c.embedding IS NOT NULL
							  AND kb.allowed_dept_ids && $2::text[]
						`
						args := []any{vecStr, req.UserDeptIDs}
						if len(req.KBIDs) > 0 {
							args = append(args, req.KBIDs)
							sqlV += fmt.Sprintf(` AND kb.id = ANY($%d::text[])`, len(args))
						}
						if len(req.DocIDs) > 0 {
							args = append(args, req.DocIDs)
							sqlV += fmt.Sprintf(` AND d.id = ANY($%d::text[])`, len(args))
						}
						if len(req.Tags) > 0 {
							args = append(args, req.Tags)
							sqlV += fmt.Sprintf(` AND (d.tags && $%d::text[] OR c.tag_name = ANY($%d::text[]))`, len(args), len(args))
						}
						args = append(args, candLimit)
						// ORDER BY distance ASC enables pgvector HNSW index (with hnsw.iterative_scan=strict_order).
						sqlV += fmt.Sprintf(` ORDER BY c.embedding <=> $1::vector ASC LIMIT $%d`, len(args))
						var qList []RankedHit
						if rows, err := p.store.Pool.Query(ctx, sqlV, args...); err == nil {
							for rows.Next() {
								var h RankedHit
								if rows.Scan(&h.ChunkID, &h.DocumentID, &h.KBID, &h.KBName, &h.Title, &h.HeadingPath, &h.Content, &h.DocType, &h.VectorScore) == nil {
									qList = append(qList, h)
								}
							}
							rows.Close()
						}
						rawLists[idx] = qList
					}
					if len(vecs) == 1 {
						queryOneVec(0, vecs[0])
					} else {
						var vecWG sync.WaitGroup
						for i, qv := range vecs {
							vecWG.Add(1)
							go func(idx int, v []float32) {
								defer vecWG.Done()
								queryOneVec(idx, v)
							}(i, qv)
						}
						vecWG.Wait()
					}
					perQueryLists := make([][]RankedHit, 0, len(rawLists))
					for _, lst := range rawLists {
						if len(lst) > 0 {
							perQueryLists = append(perQueryLists, lst)
						}
					}
					if len(perQueryLists) == 1 {
						vecHits = perQueryLists[0]
					} else if len(perQueryLists) > 1 {
						// Round-robin interleave across [original, sub1, sub2, ...]:
						// Rank #1 of original, Rank #1 of sub1, Rank #1 of sub2, Rank #2 of original, ...
						// Guarantees BOTH hops of a multi-hop query enter Top-3 without generic distractors outscoring via sum!
						seenVec := make(map[string]int, candLimit*2)
						maxLen := 0
						for _, lst := range perQueryLists {
							if len(lst) > maxLen {
								maxLen = len(lst)
							}
						}
						for rank := 0; rank < maxLen && len(vecHits) < candLimit; rank++ {
							for _, lst := range perQueryLists {
								if rank >= len(lst) {
									continue
								}
								h := lst[rank]
								if idx, dup := seenVec[h.ChunkID]; dup {
									if h.VectorScore > vecHits[idx].VectorScore {
										vecHits[idx].VectorScore = h.VectorScore
									}
								} else {
									seenVec[h.ChunkID] = len(vecHits)
									vecHits = append(vecHits, h)
									if len(vecHits) >= candLimit {
										break
									}
								}
							}
						}
					}
				}
			}
		}()
	}

	// Leg 2: PostgreSQL 17 Always-On Bilingual Keyword + Filename-Stem Retrieval (pg_trgm + OR tsquery + unnest coverage)
	if req.RetrievalMode == "hybrid" || req.RetrievalMode == "keyword" {
		legsWG.Add(1)
		go func() {
			defer legsWG.Done()
			escapedQ := escapeLikePattern(q)
			terms := extractKeywords(q)
			orTSQuery := buildSafeOrTSQuery(terms)
			escapedTerms := make([]string, 0, len(terms))
			filenameTerms := make([]string, 0, len(terms))
			for _, t := range terms {
				if et := escapeLikePattern(t); et != "" {
					escapedTerms = append(escapedTerms, et)
					if isSpecificFilenameToken(t) {
						filenameTerms = append(filenameTerms, et)
					}
				}
			}
			sqlK := `
				SELECT c.id, d.id, kb.id, kb.name, d.filename, COALESCE(c.heading_path,''), c.content,
				       COALESCE(d.doc_type,'document'),
				       LEAST(1.0,
				         COALESCE(word_similarity($1, c.content), 0) * 0.45
				         + COALESCE(word_similarity($1, COALESCE(c.heading_path,'') || ' ' || d.filename), 0) * 0.20
				         + (CASE WHEN $1 <> '' AND c.content ILIKE '%' || $2 || '%' ESCAPE '\' THEN 0.45 ELSE 0.0 END)
				         + COALESCE(ts_rank(c.tsv, plainto_tsquery('simple', $1)), 0) * 0.25
				         + (CASE WHEN $4 <> '' THEN COALESCE(ts_rank_cd(c.tsv, to_tsquery('simple', $4)), 0) * 0.35 ELSE 0.0 END)
				         + (CASE WHEN COALESCE(array_length($5::text[], 1), 0) > 0 THEN
				              COALESCE((
				                SELECT COUNT(*)::float / GREATEST(1, array_length($5::text[], 1))
				                FROM unnest($5::text[]) AS kw
				                WHERE c.content ILIKE '%' || kw || '%' ESCAPE '\'
				                   OR COALESCE(c.heading_path,'') ILIKE '%' || kw || '%' ESCAPE '\'
				              ), 0) * 0.55
				            ELSE 0.0 END)
				         + (CASE WHEN COALESCE(array_length($6::text[], 1), 0) > 0 AND EXISTS (
				              SELECT 1 FROM unnest($6::text[]) AS fkw
				              WHERE regexp_replace(d.filename, '\.[^.]+$', '') ILIKE '%' || fkw || '%' ESCAPE '\'
				            ) THEN 0.55 ELSE 0.0 END)
				       ) AS kscore
				FROM kb_chunks c
				JOIN kb_documents d ON d.id = c.doc_id
				JOIN knowledge_bases kb ON kb.id = c.kb_id
				WHERE c.enabled = TRUE
				  AND COALESCE(c.chunk_type,'text') <> 'parent'
				  AND kb.allowed_dept_ids && $3::text[]
				  AND (
				    $1 = ''
				    OR c.content ILIKE '%' || $2 || '%' ESCAPE '\'
				    OR word_similarity($1, c.content) > 0.12
				    OR c.tsv @@ plainto_tsquery('simple', $1)
				    OR ($4 <> '' AND c.tsv @@ to_tsquery('simple', $4))
				    OR (COALESCE(array_length($5::text[], 1), 0) > 0 AND EXISTS (
				          SELECT 1 FROM unnest($5::text[]) AS kw
				          WHERE c.content ILIKE '%' || kw || '%' ESCAPE '\'
				             OR COALESCE(c.heading_path,'') ILIKE '%' || kw || '%' ESCAPE '\'
				       ))
				    OR (COALESCE(array_length($6::text[], 1), 0) > 0 AND EXISTS (
				          SELECT 1 FROM unnest($6::text[]) AS fkw
				          WHERE regexp_replace(d.filename, '\.[^.]+$', '') ILIKE '%' || fkw || '%' ESCAPE '\'
				       ))
				  )
			`
			args := []any{q, escapedQ, req.UserDeptIDs, orTSQuery, escapedTerms, filenameTerms}
			if len(req.KBIDs) > 0 {
				args = append(args, req.KBIDs)
				sqlK += fmt.Sprintf(` AND kb.id = ANY($%d::text[])`, len(args))
			}
			if len(req.DocIDs) > 0 {
				args = append(args, req.DocIDs)
				sqlK += fmt.Sprintf(` AND d.id = ANY($%d::text[])`, len(args))
			}
			if len(req.Tags) > 0 {
				args = append(args, req.Tags)
				sqlK += fmt.Sprintf(` AND (d.tags && $%d::text[] OR c.tag_name = ANY($%d::text[]))`, len(args), len(args))
			}
			args = append(args, candLimit)
			sqlK += fmt.Sprintf(` ORDER BY kscore DESC, c.chunk_index ASC LIMIT $%d`, len(args))
			if rows, err := p.store.Pool.Query(ctx, sqlK, args...); err == nil {
				for rows.Next() {
					var h RankedHit
					if rows.Scan(&h.ChunkID, &h.DocumentID, &h.KBID, &h.KBName, &h.Title, &h.HeadingPath, &h.Content, &h.DocType, &h.KeywordScore) == nil {
						kwHits = append(kwHits, h)
					}
				}
				rows.Close()
			}
		}()
	}

	// Leg 3 (Optional): 2-Hop GraphRAG overlaps with Leg 1/2
	if wantGraph && q != "" {
		legsWG.Add(1)
		go func() {
			defer legsWG.Done()
			graphRes, graphErr = p.QueryGraph2Hop(ctx, q, req.UserDeptIDs, req.KBIDs, gcfg.MaxHops)
		}()
	}

	legsWG.Wait()

	// 3. Weighted RRF Fusion + Optional 2-Hop GraphRAG Fusion + FAQ Boost + Negative-Question Anti-Match Filter
	fused := FuseRRF(vecHits, kwHits, req.VectorWeight, req.KeywordWeight, req.FAQBoost)
	fused = p.filterNegativeFAQHits(ctx, q, fused)
	if oq := strings.TrimSpace(req.OriginalQuery); oq != "" && oq != q {
		fused = p.filterNegativeFAQHits(ctx, oq, fused)
	}

	graphUsed := false
	var graphPaths []GraphPathEdge
	graphSummary := ""
	if wantGraph && q != "" && graphErr == nil && graphRes != nil && (len(graphRes.Paths) > 0 || len(graphRes.LinkedChunks) > 0) {
		graphUsed = true
		graphPaths = graphRes.Paths
		graphSummary = graphRes.SummaryText
		seenChunk := map[string]int{}
		for i, h := range fused {
			seenChunk[h.ChunkID] = i
		}
		for _, gh := range graphRes.LinkedChunks {
			if idx, ok := seenChunk[gh.ChunkID]; ok {
				// Boost chunks corroborated by 2-hop Knowledge Graph paths
				fused[idx].Score = math.Min(1.0, fused[idx].Score+0.12)
				if !strings.Contains(fused[idx].MatchType, "graph") {
					fused[idx].MatchType += "+graph"
				}
			} else {
				if gh.Score < 0.55 {
					gh.Score = 0.55
				}
				fused = append(fused, gh)
				seenChunk[gh.ChunkID] = len(fused) - 1
			}
		}
		// Re-sort after GraphRAG fusion so newly discovered 2-hop bridge chunks are NEVER truncated
		// before entering the cross-encoder reranker pool!
		sort.SliceStable(fused, func(i, j int) bool { return fused[i].Score > fused[j].Score })
	}

	// 3.5 Parent-Child Small-to-Big Resolution + Wiki Boost (1.3x) + Multimodal Image Metadata
	if kbCfg.Advanced.EnableParentResolve {
		fused = p.ResolveParentAndEnrichHits(ctx, fused, kbCfg.Advanced.WikiBoostFactor)
	}

	// 4. Pluggable 3-Mode Composite Reranker (Remote Cross-Encoder / LLM Listwise / Local Hybrid)
	reranked := false
	rerankDriver := "off"
	if rerankMode != "off" && len(fused) > 1 {
		reranker := NewCompositeReranker(p.store, p.vault)
		capN := min(30, len(fused))
		if len(subQueries) > 0 {
			capN = min(36, len(fused))
		}
		cands := make([]core.RerankCandidate, capN)
		for i := 0; i < capN; i++ {
			rrText := fused[i].Content
			var hdrParts []string
			if docTitle := strings.TrimSpace(strings.TrimSuffix(fused[i].Title, ".md")); docTitle != "" && !strings.Contains(rrText, docTitle) {
				hdrParts = append(hdrParts, docTitle)
			}
			if hp := strings.TrimSpace(fused[i].HeadingPath); hp != "" && !strings.Contains(rrText, hp) {
				hdrParts = append(hdrParts, hp)
			}
			if len(hdrParts) > 0 {
				rrText = "[" + strings.Join(hdrParts, " § ") + "]\n" + rrText
			}
			cands[i] = core.RerankCandidate{
				ID:             fused[i].ChunkID,
				Text:           rrText,
				RetrievalScore: fused[i].Score,
				ChunkType:      fused[i].ChunkType,
				IsFAQ:          fused[i].DocType == "faq",
			}
		}
		if rrScores, drv, rErr := reranker.RerankWithMode(ctx, q, cands, rerankMode, kbCfg.RerankModelID, kbCfg.LLMModelID); rErr == nil && len(rrScores) > 0 {
			reordered := make([]RankedHit, 0, len(rrScores))
			for _, sc := range rrScores {
				if sc.Index >= 0 && sc.Index < capN {
					h := fused[sc.Index]
					h.RerankScore = sc.ModelScore
					h.Score = sc.CompositeScore
					if h.DocType == "faq" && req.FAQBoost > 1.0 {
						h.Score = math.Min(1.0, h.Score*req.FAQBoost)
					}
					if !strings.Contains(h.MatchType, "rerank") {
						h.MatchType += "+rerank"
					}
					reordered = append(reordered, h)
				}
			}
			if len(reordered) > 0 {
				fused = reordered
				reranked = true
				rerankDriver = drv
			}
		}
	}

	// 4.5 Explicit Filename Affinity Preservation:
	// When a user explicitly cites a specific document filename/stem in the query (e.g. "根据《2026差旅规范.pdf》" or "Based on convfinqa_061.md"),
	// preserve a crisp post-rerank affinity bonus so cross-encoders never let a lookalike doc outrank the explicitly named file.
	applyExplicitFilenameAffinity(q, fused)

	// 5. Threshold Filtering with WeKnora-style graceful degradation
	filtered := FilterWithDegradation(fused, req.SimilarityThreshold)

	// 6. Per-Document Diversity Soft Cap + MMR Diversity Selection (prevents one long document from hogging all TopK slots in multi-hop RAG)
	var finalHits []RankedHit
	if useMMR {
		diversified := ApplyPerDocDiversityCap(filtered, min(len(filtered), max(req.TopK*2, req.TopK+6)))
		finalHits = SelectMMR(diversified, req.TopK, req.MMRLambda)
	} else {
		finalHits = ApplyPerDocDiversityCap(filtered, req.TopK)
	}
	if finalHits == nil {
		finalHits = make([]RankedHit, 0)
	}
	if req.NeighborWindow > 0 {
		p.enrichNeighborContext(ctx, finalHits, req.NeighborWindow)
	}

	engineLabel := "pgvector+pg_trgm (RRF)"
	if len(vecHits) == 0 && len(kwHits) > 0 {
		engineLabel = "pg_trgm+fts (Keyword)"
	} else if len(vecHits) > 0 && len(kwHits) == 0 {
		engineLabel = "pgvector (Semantic)"
	}
	if hydeUsed {
		engineLabel += "+HyDE"
	}
	if graphUsed {
		engineLabel += "+GraphRAG"
	}
	if reranked {
		engineLabel += "+Rerank(" + rerankDriver + ")"
	}
	if useMMR {
		engineLabel += "+MMR"
	}

	return &AdvancedSearchResponse{
		Items:        finalHits,
		EngineUsed:   engineLabel,
		Reranked:     reranked,
		RerankDriver: rerankDriver,
		HyDEUsed:     hydeUsed,
		MMREnabled:   useMMR,
		GraphUsed:    graphUsed,
		GraphPaths:   graphPaths,
		GraphSummary: graphSummary,
		LatencyMs:    time.Since(start).Milliseconds(),
	}, nil
}

func (p *PGKnowledgeEngine) collectAuthorizedRAGFlowDatasets(ctx context.Context, userDeptIDs, allowedKBIDs []string, fallback string) []string {
	q := `SELECT external_dataset_id FROM knowledge_bases WHERE external_dataset_id <> '' AND allowed_dept_ids && $1::text[]`
	args := []any{userDeptIDs}
	if len(allowedKBIDs) > 0 {
		q += ` AND id = ANY($2::text[])`
		args = append(args, allowedKBIDs)
	}
	var ids []string
	if rows, err := p.store.Pool.Query(ctx, q, args...); err == nil {
		for rows.Next() {
			var ds string
			if rows.Scan(&ds) == nil && ds != "" {
				ids = append(ids, ds)
			}
		}
		rows.Close()
	}
	if len(ids) == 0 && fallback != "" {
		ids = append(ids, fallback)
	}
	return ids
}

// OpenAICompatEmbedding calls any OpenAI-compatible /embeddings endpoint (text-embedding-3-small / BGE-M3 / Qwen / Ollama).
type OpenAICompatEmbedding struct {
	BaseURL string
	APIKey  string
	Model   string
	Dims    int
}

func (e *OpenAICompatEmbedding) Name() string {
	m := e.Model
	if m == "" {
		m = "text-embedding-3-small"
	}
	return fmt.Sprintf("openai-compat (%s)", m)
}

func (e *OpenAICompatEmbedding) Dimensions() int {
	if e.Dims <= 0 {
		return 1024
	}
	return e.Dims
}

func (e *OpenAICompatEmbedding) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	if e.APIKey == "" || e.BaseURL == "" {
		return nil, fmt.Errorf("embedding api key not configured; falling back to pg_trgm full-text index")
	}
	if err := security.ValidateServiceEndpointURL(e.BaseURL); err != nil {
		return nil, fmt.Errorf("embedding endpoint blocked by SSRF policy: %w", err)
	}
	modelName := e.Model
	if modelName == "" {
		modelName = "text-embedding-3-small"
	}
	// Hot single-query and small multi-hop query batches (len<=4) benefit from bounded TTL caching,
	// preventing duplicate upstream embedding round-trips and burst rate-limit timeouts.
	if len(texts) == 1 && len(texts[0]) > 0 && len(texts[0]) <= 2000 {
		cacheKey := buildEmbedCacheKey(e.BaseURL, modelName, e.Dims, texts[0])
		vec, err := defaultQueryEmbeddingCache.GetOrCompute(ctx, cacheKey, func(cctx context.Context) ([]float32, error) {
			res, err := e.embedUncached(cctx, modelName, texts)
			if err != nil {
				return nil, err
			}
			if len(res) == 0 || len(res[0]) == 0 {
				return nil, fmt.Errorf("embedding api returned empty vector")
			}
			return res[0], nil
		})
		if err != nil {
			return nil, err
		}
		return [][]float32{vec}, nil
	}
	if len(texts) > 1 && len(texts) <= 4 {
		allEligible := true
		for _, t := range texts {
			if len(t) == 0 || len(t) > 2000 {
				allEligible = false
				break
			}
		}
		if allEligible {
			out := make([][]float32, len(texts))
			var missIdx []int
			var missTexts []string
			var missKeys []string
			for i, t := range texts {
				ck := buildEmbedCacheKey(e.BaseURL, modelName, e.Dims, t)
				if vec, ok := defaultQueryEmbeddingCache.Get(ck); ok {
					out[i] = vec
				} else {
					missIdx = append(missIdx, i)
					missTexts = append(missTexts, t)
					missKeys = append(missKeys, ck)
				}
			}
			if len(missTexts) == 0 {
				return out, nil
			}
			fetched, err := e.embedUncached(ctx, modelName, missTexts)
			if err != nil {
				return nil, err
			}
			if len(fetched) != len(missTexts) {
				return nil, fmt.Errorf("embedding api returned %d vectors for %d texts", len(fetched), len(missTexts))
			}
			for j, idx := range missIdx {
				out[idx] = fetched[j]
				defaultQueryEmbeddingCache.Put(missKeys[j], fetched[j])
			}
			return out, nil
		}
	}
	return e.embedUncached(ctx, modelName, texts)
}

// sanitizeEmbeddingTexts ensures every input is non-empty and safely bounded within 8K-token model limits
// (e.g. SiliconFlow BAAI/bge-m3 rejects >8192-token inputs with HTTP 400 code 20015).
func sanitizeEmbeddingTexts(texts []string, maxRunes int) []string {
	if maxRunes <= 0 {
		maxRunes = 6000
	}
	clean := make([]string, len(texts))
	for i, t := range texts {
		s := strings.TrimSpace(t)
		if s == "" {
			clean[i] = " "
			continue
		}
		runes := []rune(s)
		if len(runes) > maxRunes {
			clean[i] = string(runes[:maxRunes])
		} else {
			clean[i] = s
		}
	}
	return clean
}

// applyExplicitFilenameAffinity rewards hits whose exact filename or filename stem
// is explicitly referenced in the user's query (e.g. "Based on convfinqa_061.md" or "依据 2026差旅制度.pdf").
func applyExplicitFilenameAffinity(query string, hits []RankedHit) {
	qLow := strings.ToLower(strings.TrimSpace(query))
	if qLow == "" || len(hits) <= 1 {
		return
	}
	boosted := false
	for i := range hits {
		title := strings.ToLower(strings.TrimSpace(hits[i].Title))
		if title == "" {
			continue
		}
		stem := title
		if dot := strings.LastIndexByte(title, '.'); dot > 0 {
			stem = title[:dot]
		}
		stemRunes := []rune(stem)
		if len(stemRunes) < 5 {
			continue
		}
		exactFile := strings.Contains(qLow, title)
		exactStem := !exactFile && isSpecificFilenameToken(stem) && strings.Contains(qLow, stem)
		if exactFile || exactStem {
			bonus := 0.16
			if exactFile {
				bonus = 0.22
			}
			hits[i].Score = math.Min(1.0, hits[i].Score+bonus)
			boosted = true
		}
	}
	if boosted {
		sort.SliceStable(hits, func(i, j int) bool { return hits[i].Score > hits[j].Score })
	}
}

// embedBatchedSafe embeds texts in bounded concurrent batches (up to 4 parallel workers) and bisects any failing batch
// so one oversized or anomalous chunk never causes neighboring chunks in the same batch to lose their vectors silently.
func embedBatchedSafe(ctx context.Context, emb core.EmbeddingProvider, texts []string, batchSize int) (map[int][]float32, error) {
	out := make(map[int][]float32, len(texts))
	if emb == nil || len(texts) == 0 {
		return out, nil
	}
	if batchSize <= 0 {
		batchSize = 32
	}
	var mu sync.Mutex
	var lastErr error
	var embedRange func(start, end int)
	embedRange = func(start, end int) {
		if start >= end || ctx.Err() != nil {
			return
		}
		sub := texts[start:end]
		vecs, err := emb.Embed(ctx, sub)
		if err == nil && len(vecs) == len(sub) {
			mu.Lock()
			for j, v := range vecs {
				if len(v) == 1024 {
					out[start+j] = v
				}
			}
			mu.Unlock()
			return
		}
		if err != nil {
			mu.Lock()
			lastErr = err
			mu.Unlock()
		}
		if len(sub) == 1 {
			// Final retry with tighter truncation (2400 runes) for ultra-dense formula/table chunks
			r := []rune(strings.TrimSpace(sub[0]))
			if len(r) > 2400 {
				if vecs2, err2 := emb.Embed(ctx, []string{string(r[:2400])}); err2 == nil && len(vecs2) == 1 && len(vecs2[0]) == 1024 {
					mu.Lock()
					out[start] = vecs2[0]
					mu.Unlock()
					return
				}
			}
			log.Printf("[rag-embed] single chunk embed skipped (idx=%d, runes=%d): %v", start, len(r), err)
			return
		}
		mid := start + len(sub)/2
		embedRange(start, mid)
		embedRange(mid, end)
	}

	type batchJob struct{ start, end int }
	jobs := make([]batchJob, 0, (len(texts)+batchSize-1)/batchSize)
	for start := 0; start < len(texts); start += batchSize {
		jobs = append(jobs, batchJob{start: start, end: min(len(texts), start+batchSize)})
	}
	if len(jobs) == 1 {
		embedRange(jobs[0].start, jobs[0].end)
		return out, lastErr
	}
	workers := 4
	if len(jobs) < workers {
		workers = len(jobs)
	}
	ch := make(chan batchJob, len(jobs))
	for _, jb := range jobs {
		ch <- jb
	}
	close(ch)
	var wg sync.WaitGroup
	wg.Add(workers)
	for w := 0; w < workers; w++ {
		go func() {
			defer wg.Done()
			for jb := range ch {
				embedRange(jb.start, jb.end)
			}
		}()
	}
	wg.Wait()
	return out, lastErr
}

func (e *OpenAICompatEmbedding) embedUncached(ctx context.Context, modelName string, texts []string) ([][]float32, error) {
	safeTexts := sanitizeEmbeddingTexts(texts, 6000)
	payload := map[string]any{"model": modelName, "input": safeTexts}
	if e.Dims > 0 && strings.Contains(strings.ToLower(modelName), "text-embedding-3") {
		payload["dimensions"] = e.Dims
	}
	body, _ := json.Marshal(payload)
	url := strings.TrimRight(e.BaseURL, "/") + "/embeddings"

	maxAttempts := 3
	if len(texts) <= 4 {
		// Interactive query path: fast-fail cold sockets in 10s and retry once on transient drop.
		maxAttempts = 2
	}
	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		attemptCtx := ctx
		var cancel context.CancelFunc
		if len(texts) <= 4 {
			attemptCtx, cancel = context.WithTimeout(ctx, queryEmbeddingAttemptTTL)
		} else {
			attemptCtx, cancel = context.WithTimeout(ctx, 25*time.Second)
		}
		req, err := http.NewRequestWithContext(attemptCtx, http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			if cancel != nil {
				cancel()
			}
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+e.APIKey)

		resp, err := embeddingHTTPClient.Do(req)
		if err != nil {
			if cancel != nil {
				cancel()
			}
			lastErr = err
			if attempt+1 < maxAttempts && ctx.Err() == nil {
				backoff := time.Duration(250*(attempt+1)) * time.Millisecond
				if len(texts) > 4 {
					backoff = time.Duration(500*(1<<attempt)) * time.Millisecond
				}
				select {
				case <-time.After(backoff):
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			log.Printf("[rag-embed] batch embed failed after %d attempts (n=%d, model=%s): %v", attempt+1, len(texts), modelName, lastErr)
			return nil, lastErr
		}
		if resp.StatusCode >= 300 {
			retryAfter := strings.TrimSpace(resp.Header.Get("Retry-After"))
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			resp.Body.Close()
			if cancel != nil {
				cancel()
			}
			bodyStr := strings.TrimSpace(string(b))
			lastErr = fmt.Errorf("embedding api status %d: %s", resp.StatusCode, bodyStr)
			transientShort400 := resp.StatusCode == 400 && strings.Contains(bodyStr, "20015") && allTextsWithinRunes(safeTexts, 2400)
			if attempt+1 < maxAttempts && (resp.StatusCode == 429 || resp.StatusCode >= 500 || transientShort400) && ctx.Err() == nil {
				backoff := time.Duration(250*(attempt+1)) * time.Millisecond
				if len(texts) > 4 {
					backoff = time.Duration(500*(1<<attempt)) * time.Millisecond
				}
				if sec, pErr := strconv.Atoi(retryAfter); pErr == nil && sec > 0 && sec <= 4 {
					backoff = time.Duration(sec) * time.Second
				}
				select {
				case <-time.After(backoff):
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			log.Printf("[rag-embed] batch embed HTTP failure after %d attempts (n=%d, model=%s): %v", attempt+1, len(texts), modelName, lastErr)
			return nil, lastErr
		}
		var parsed struct {
			Data []struct {
				Embedding []float32 `json:"embedding"`
			} `json:"data"`
		}
		decErr := json.NewDecoder(resp.Body).Decode(&parsed)
		resp.Body.Close()
		if cancel != nil {
			cancel()
		}
		if decErr != nil {
			return nil, decErr
		}
		out := make([][]float32, len(parsed.Data))
		for i, d := range parsed.Data {
			out[i] = d.Embedding
		}
		return out, nil
	}
	return nil, lastErr
}

func allTextsWithinRunes(texts []string, maxRunes int) bool {
	for _, t := range texts {
		if len([]rune(t)) > maxRunes {
			return false
		}
	}
	return len(texts) > 0
}

// Legacy helper retained for unit test compatibility
func chunkMarkdown(md string, maxRunes int) []string {
	chs, _, _ := ChunkMarkdownHeaderAware("", md, max(120, maxRunes), 0)
	if len(chs) >= 2 {
		out := make([]string, len(chs))
		for i, c := range chs {
			out[i] = c.Content
		}
		return out
	}
	paras := strings.Split(strings.TrimSpace(md), "\n\n")
	var chunks []string
	var cur strings.Builder
	for _, p := range paras {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if cur.Len() > 0 && len([]rune(cur.String()))+len([]rune(p)) > maxRunes {
			chunks = append(chunks, cur.String())
			cur.Reset()
		}
		if cur.Len() > 0 {
			cur.WriteString("\n\n")
		}
		cur.WriteString(p)
	}
	if cur.Len() > 0 {
		chunks = append(chunks, cur.String())
	}
	return chunks
}

// escapeLikePattern escapes SQL LIKE/ILIKE metacharacters (\, %, _) so queries like "100%" or "user_id" match literally.
func escapeLikePattern(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}

func formatVector(v []float32) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, f := range v {
		if i > 0 {
			b.WriteByte(',')
		}
		if math.IsNaN(float64(f)) || math.IsInf(float64(f), 0) {
			f = 0
		}
		fmt.Fprintf(&b, "%g", f)
	}
	b.WriteByte(']')
	return b.String()
}

var ragStopwords = map[string]bool{
	// English stopwords
	"a": true, "an": true, "the": true, "is": true, "are": true, "was": true, "were": true,
	"be": true, "been": true, "being": true, "have": true, "has": true, "had": true,
	"do": true, "does": true, "did": true, "of": true, "in": true, "on": true, "at": true,
	"to": true, "for": true, "with": true, "by": true, "from": true, "as": true, "into": true,
	"about": true, "that": true, "this": true, "these": true, "those": true, "it": true, "its": true,
	"and": true, "or": true, "but": true, "if": true, "than": true, "then": true, "so": true,
	"what": true, "when": true, "where": true, "which": true, "who": true, "whom": true, "whose": true,
	"why": true, "how": true, "can": true, "could": true, "would": true, "should": true, "will": true,
	"there": true, "their": true, "they": true, "them": true, "you": true, "your": true, "we": true, "our": true,
	// Conversational query-framing boilerplate (prevents meta-wrapper words from diluting BM25/FTS precision)
	"find": true, "regarding": true, "please": true, "explain": true, "describe": true, "tell": true,
	"give": true, "show": true, "based": true, "according": true, "lookup": true, "search": true, "summarize": true,
	// Chinese high-frequency question & framing stopwords
	"什么": true, "哪些": true, "多少": true, "怎么": true, "如何": true, "为什么": true, "哪里": true, "哪个": true,
	"请问": true, "一下": true, "帮我": true, "告诉": true, "查询": true, "根据": true, "知识库": true, "有关": true, "关于": true,
	"查找": true, "检索": true, "说明": true, "介绍": true, "总结": true, "列出": true, "查看": true, "相关": true, "依据": true, "资料": true,
}

// extractKeywords extracts high-signal bilingual keywords (Latin/numeric tokens + meaningful Chinese phrases)
// while filtering out interrogative/functional stopwords so Leg 2 keyword search matches accurately in both EN & ZH.
func extractKeywords(q string) []string {
	q = strings.TrimSpace(q)
	if q == "" {
		return nil
	}
	seen := make(map[string]bool)
	var out []string
	add := func(tok string) {
		tok = strings.TrimSpace(tok)
		if tok == "" {
			return
		}
		low := strings.ToLower(tok)
		if ragStopwords[low] || seen[low] {
			return
		}
		seen[low] = true
		out = append(out, tok)
	}

	// 1. Extract quoted/bracketed entities first (e.g. 《战国无双3》, "Good Sam", 「FDE」)
	for _, pair := range [][2]rune{{'《', '》'}, {'「', '」'}, {'“', '”'}, {'"', '"'}, {'\'', '\''}} {
		runes := []rune(q)
		for i := 0; i < len(runes); i++ {
			if runes[i] == pair[0] {
				for j := i + 1; j < len(runes); j++ {
					if runes[j] == pair[1] {
						inner := strings.TrimSpace(string(runes[i+1 : j]))
						if len([]rune(inner)) >= 2 && len([]rune(inner)) <= 24 {
							add(inner)
						}
						i = j
						break
					}
				}
			}
		}
	}

	// 2. Scan Latin/alphanumeric tokens and contiguous CJK runs
	var latin []rune
	var cjk []rune
	flushLatin := func() {
		if len(latin) >= 2 {
			rawTok := strings.Trim(string(latin), "-_")
			if len(rawTok) >= 2 {
				add(rawTok)
				// Expand ONLY hyphenated alphabetic prose compounds (e.g. "high-dose" -> "high", "dose";
				// "N-terminal" -> "terminal"; "cross-encoder" -> "cross", "encoder").
				// NEVER split underscored identifiers/filenames (e.g. "convfinqa_061" -> "convfinqa") or digit-bearing codes,
				// which would pollute filenameTerms with shared corpus prefixes!
				if strings.ContainsRune(rawTok, '-') && !strings.ContainsRune(rawTok, '_') {
					hasDigit := false
					for _, ch := range rawTok {
						if ch >= '0' && ch <= '9' {
							hasDigit = true
							break
						}
					}
					if !hasDigit {
						for _, part := range strings.Split(rawTok, "-") {
							if len(part) >= 3 {
								add(part)
							}
						}
					}
				}
			}
		}
		latin = latin[:0]
	}
	flushCJK := func() {
		if len(cjk) >= 2 {
			rawCJK := string(cjk)
			// Prefer pure-Go gse (Jieba) search-engine segmentation so long Chinese compound queries
			// never lose middle technical/domain words.
			if segWords := SegmentChineseSearchWords(rawCJK); len(segWords) > 0 {
				for _, w := range segWords {
					if len([]rune(strings.TrimSpace(w))) >= 2 {
						add(w)
					}
				}
			} else {
				// Fallback particle splitter only if embedded dictionary failed to load
				var seg []rune
				flushSeg := func() {
					if len(seg) >= 2 && len(seg) <= 8 {
						add(string(seg))
					} else if len(seg) > 8 {
						add(string(seg[:4]))
						add(string(seg[len(seg)-4:]))
					}
					seg = seg[:0]
				}
				for _, r := range cjk {
					switch r {
					case '的', '是', '在', '了', '吗', '呢', '吧', '与', '和', '由', '为', '于', '有', '被', '把', '将', '及', '或', '哪', '几':
						flushSeg()
					default:
						seg = append(seg, r)
					}
				}
				flushSeg()
			}
		}
		cjk = cjk[:0]
	}
	for _, r := range q {
		if r >= 0x4e00 && r <= 0x9fff {
			flushLatin()
			cjk = append(cjk, r)
		} else if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			flushCJK()
			latin = append(latin, r)
		} else {
			flushLatin()
			flushCJK()
		}
	}
	flushLatin()
	flushCJK()

	if len(out) > 16 {
		// Prioritize high-specificity tokens (quoted entities, codes/digits/acronyms/filenames, longer domain terms)
		// before truncating so late-sentence rare entities are never chopped off in long queries.
		type scoredKw struct {
			tok   string
			score int
			idx   int
		}
		ranked := make([]scoredKw, len(out))
		for i, tok := range out {
			ranked[i] = scoredKw{tok: tok, score: keywordSpecificityScore(tok, i), idx: i}
		}
		sort.SliceStable(ranked, func(i, j int) bool {
			if ranked[i].score != ranked[j].score {
				return ranked[i].score > ranked[j].score
			}
			return ranked[i].idx < ranked[j].idx
		})
		out = make([]string, 16)
		for i := 0; i < 16; i++ {
			out[i] = ranked[i].tok
		}
	}
	return out
}

func keywordSpecificityScore(tok string, origIdx int) int {
	score := 0
	runes := []rune(tok)
	hasDigit, hasDelim, hasCJK := false, false, false
	upperCount := 0
	hasInternalUpper := false
	for i, r := range runes {
		switch {
		case r >= '0' && r <= '9':
			hasDigit = true
		case r >= 'A' && r <= 'Z':
			upperCount++
			if i > 0 {
				hasInternalUpper = true
			}
		case r == '_' || r == '-':
			hasDelim = true
		case r >= 0x4e00 && r <= 0x9fff:
			hasCJK = true
		}
	}
	if hasDelim {
		score += 40
	}
	if hasDigit {
		score += 35
	}
	if upperCount >= 2 || hasInternalUpper {
		// True acronyms / identifiers (MDA5, EB1, GDP, WeKnora, SKU)
		score += 30
	} else if upperCount == 1 && origIdx > 0 && len(runes) >= 3 {
		// Mid-sentence capitalized proper nouns (ignore routine sentence-initial capitalization)
		score += 12
	}
	if hasCJK && len(runes) >= 3 {
		score += 25
	} else if !hasCJK && len(runes) >= 7 {
		score += 18
	}
	return score
}

var genericFileExtTokens = map[string]bool{
	"md": true, "markdown": true, "pdf": true, "doc": true, "docx": true, "txt": true,
	"csv": true, "tsv": true, "xls": true, "xlsx": true, "ppt": true, "pptx": true,
	"json": true, "html": true, "htm": true, "xml": true, "png": true, "jpg": true,
	"jpeg": true, "webp": true, "file": true, "document": true, "based": true,
}

// isSpecificFilenameToken returns true when a keyword is specific enough to match against document filename stems
// (e.g. "convfinqa_004", "SOP-2026", "员工手册", "财报") without matching generic words or extensions.
func isSpecificFilenameToken(tok string) bool {
	low := strings.ToLower(strings.TrimSpace(tok))
	if genericFileExtTokens[low] {
		return false
	}
	runes := []rune(low)
	hasCJK := false
	hasDelimOrDigit := false
	for _, r := range runes {
		if r >= 0x4e00 && r <= 0x9fff {
			hasCJK = true
		}
		if (r >= '0' && r <= '9') || r == '_' || r == '-' {
			hasDelimOrDigit = true
		}
	}
	if hasCJK {
		return len(runes) >= 3
	}
	if hasDelimOrDigit {
		return len(runes) >= 4
	}
	return len(runes) >= 6
}

// decomposeCompoundQuery deterministically splits two-hop / comparative bilingual queries
// (e.g. "上海和北京2021年的GDP分别是多少？", "Who won the men's and women's singles Australian Open 2022?",
// "《李茂扮太子》是什么类型的电影？它的导演是谁？") into up to 2 focused sub-queries with zero LLM latency.
// All sub-queries are batched into the same single embedding RPC alongside the original query.
func decomposeCompoundQuery(q string) []string {
	q = strings.TrimSpace(q)
	if len([]rune(q)) < 8 {
		return nil
	}
	var subs []string
	addSub := func(s string) {
		s = strings.TrimSpace(strings.Join(strings.Fields(s), " "))
		if len([]rune(s)) < 4 || strings.EqualFold(s, q) {
			return
		}
		for _, ex := range subs {
			if strings.EqualFold(ex, s) {
				return
			}
		}
		if len(subs) < 2 {
			subs = append(subs, s)
		}
	}

	// 1. Multi-question sentence split ("Q1？Q2？" or "Q1? Q2?")
	qNorm := strings.ReplaceAll(q, "？", "?")
	if strings.Count(qNorm, "?") >= 2 || (strings.Count(qNorm, "?") == 1 && !strings.HasSuffix(qNorm, "?")) {
		parts := strings.Split(qNorm, "?")
		var clean []string
		for _, pt := range parts {
			if t := strings.TrimSpace(pt); len([]rune(t)) >= 4 {
				clean = append(clean, t)
			}
		}
		if len(clean) >= 2 {
			addSub(clean[0])
			second := clean[1]
			// Carry subject entity from first question into second if second uses an anaphoric pronoun
			if strings.ContainsAny(second, "它他她其") || strings.Contains(strings.ToLower(second), " it") || strings.Contains(strings.ToLower(second), " its") {
				kws := extractKeywords(clean[0])
				if len(kws) > 0 {
					second = kws[0] + " " + second
				}
			}
			addSub(second)
			return subs
		}
	}

	// 2. English compound questions: "... and who/what/when/where/which/how ..." or "X and Y" coordination
	low := strings.ToLower(q)
	for _, wh := range []string{" and who ", " and what ", " and when ", " and where ", " and which ", " and how "} {
		if idx := strings.Index(low, wh); idx > 6 {
			left := strings.TrimSpace(q[:idx])
			right := strings.TrimSpace(q[idx+5:]) // drop " and "
			addSub(left)
			// Carry primary entity tokens from left clause into right clause
			kws := extractKeywords(left)
			if len(kws) > 0 {
				prefix := strings.Join(kws[:min(3, len(kws))], " ")
				addSub(prefix + " " + right)
			} else {
				addSub(right)
			}
			return subs
		}
	}
	if idx := strings.Index(low, " and "); idx > 3 && idx+5 < len(q)-2 && q[idx-1] != ',' {
		words := strings.Fields(q)
		for i, w := range words {
			if strings.EqualFold(w, "and") && i > 0 && i < len(words)-1 {
				leftTok := words[i-1]
				rightTok := words[i+1]
				if strings.HasSuffix(leftTok, ",") || strings.HasSuffix(leftTok, ";") {
					continue
				}
				// Strip trailing punctuation on rightTok for clean detection, keep suffix intact
				prefix := strings.Join(words[:i-1], " ")
				suffix := strings.Join(words[i+2:], " ")
				if !ragStopwords[strings.ToLower(strings.Trim(leftTok, "?,.'\""))] &&
					!ragStopwords[strings.ToLower(strings.Trim(rightTok, "?,.'\""))] {
					addSub(strings.TrimSpace(prefix + " " + leftTok + " " + suffix))
					addSub(strings.TrimSpace(prefix + " " + rightTok + " " + suffix))
					return subs
				}
			}
		}
	}

	// 3. Chinese coordinated entity split ("A和B", "A与B", "A及B", "A跟B")
	runes := []rune(q)
	conjIdx := -1
	for i := 2; i < len(runes)-2; i++ {
		if runes[i] == '和' || runes[i] == '与' || runes[i] == '及' || runes[i] == '跟' {
			conjIdx = i
			break
		}
	}
	if conjIdx > 0 {
		leftRunes := runes[:conjIdx]
		rightRunes := runes[conjIdx+1:]
		// Determine natural span length (2..4 runes or 4-digit year) on each side of the conjunction
		spanLen := func(rs []rune, fromRight bool) int {
			if len(rs) == 0 {
				return 0
			}
			// Check 4-digit year (e.g. 2022和2023)
			if fromRight && len(rs) >= 4 && rs[len(rs)-1] >= '0' && rs[len(rs)-1] <= '9' {
				k := 0
				for k < len(rs) && rs[len(rs)-1-k] >= '0' && rs[len(rs)-1-k] <= '9' {
					k++
				}
				if k >= 2 && k <= 6 {
					return k
				}
			}
			if !fromRight && rs[0] >= '0' && rs[0] <= '9' {
				k := 0
				for k < len(rs) && rs[k] >= '0' && rs[k] <= '9' {
					k++
				}
				if k >= 2 && k <= 6 {
					return k
				}
			}
			// Check boundary markers (的/在/年/市/省/会)
			if fromRight {
				for back := 2; back <= min(5, len(rs)); back++ {
					ch := rs[len(rs)-back]
					if ch == '的' || ch == '在' || ch == '中' || ch == '里' || ch == '会' || ch == '年' {
						if back > 2 {
							return back - 1
						}
					}
				}
				return min(3, len(rs))
			}
			for fwd := 2; fwd <= min(5, len(rs)); fwd++ {
				ch := rs[fwd-1]
				if ch == '的' || ch == '分' || ch == '年' || ch == '是' || ch == '在' || ch == '有' || ch == '获' || ch == '5' || ch == '2' {
					if fwd > 2 {
						return fwd - 1
					}
				}
			}
			return min(3, len(rs))
		}
		lSpan := spanLen(leftRunes, true)
		rSpan := spanLen(rightRunes, false)
		// If left side is short (<=5 runes), treat the entire left side as entity A
		if len(leftRunes) <= 5 {
			lSpan = len(leftRunes)
		}
		prefix := string(leftRunes[:len(leftRunes)-lSpan])
		entA := string(leftRunes[len(leftRunes)-lSpan:])
		entB := string(rightRunes[:rSpan])
		suffix := string(rightRunes[rSpan:])
		// Remove "分别" from single-branch sub-queries so embeddings match single-fact passages cleanly
		cleanSuffix := strings.ReplaceAll(suffix, "分别", "")
		addSub(prefix + " " + entA + " " + cleanSuffix)
		addSub(prefix + " " + entB + " " + cleanSuffix)
	}
	return subs
}

// buildSafeOrTSQuery turns extracted alphanumeric keywords into a PostgreSQL OR tsquery ("super | bowl | 2022").
func buildSafeOrTSQuery(terms []string) string {
	var safe []string
	seen := make(map[string]bool)
	for _, t := range terms {
		for _, part := range strings.Fields(t) {
			var b strings.Builder
			for _, r := range strings.ToLower(part) {
				if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || (r >= 0x4e00 && r <= 0x9fff) {
					b.WriteRune(r)
				}
			}
			s := b.String()
			if len([]rune(s)) >= 2 && !ragStopwords[s] && !seen[s] {
				seen[s] = true
				safe = append(safe, s)
			}
		}
		if len(safe) >= 16 {
			break
		}
	}
	return strings.Join(safe, " | ")
}
