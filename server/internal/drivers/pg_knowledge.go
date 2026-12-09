package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
)

// PGKnowledgeEngine implements core.KnowledgeEngine using PostgreSQL 17 (pgvector cosine + tsvector hybrid)
// with SQL-enforced department RBAC & Agent KB-scope pre-filtering.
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

func (p *PGKnowledgeEngine) Name() string { return "pgvector (PostgreSQL 17 Hybrid Vector + FTS)" }

// resolveEmbedding builds an active EmbeddingProvider from env or falls back to the active OpenAI-compatible
// model provider API key stored in PostgreSQL (using text-embedding-3-small @ 1024 dims).
func (p *PGKnowledgeEngine) resolveEmbedding(ctx context.Context) core.EmbeddingProvider {
	if oe, ok := p.embedding.(*OpenAICompatEmbedding); ok && oe != nil && oe.APIKey != "" && oe.BaseURL != "" {
		return oe
	}
	if p.store != nil && p.vault != nil {
		var baseURL, encKey string
		err := p.store.Pool.QueryRow(ctx, `
			SELECT base_url, api_key_encrypted FROM model_providers
			WHERE enabled=TRUE AND api_key_encrypted <> ''
			ORDER BY is_default DESC, created_at DESC LIMIT 1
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

func (p *PGKnowledgeEngine) IndexMarkdown(ctx context.Context, kbID string, docID string, markdown string, deptIDs []string) error {
	chunks := chunkMarkdown(markdown, 600)
	if len(chunks) == 0 {
		return nil
	}

	var vectors [][]float32
	if emb := p.resolveEmbedding(ctx); emb != nil {
		if vecs, err := emb.Embed(ctx, chunks); err == nil && len(vecs) == len(chunks) {
			vectors = vecs
		}
	}

	for i, c := range chunks {
		chunkID := "chk-" + uuid.NewString()[:8]
		if len(vectors) == len(chunks) && len(vectors[i]) == 1024 {
			vecStr := formatVector(vectors[i])
			_, err := p.store.Pool.Exec(ctx,
				`INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content, embedding) VALUES ($1,$2,$3,$4,$5,$6::vector)`,
				chunkID, kbID, docID, i, c, vecStr)
			if err != nil {
				return err
			}
		} else {
			_, err := p.store.Pool.Exec(ctx,
				`INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content) VALUES ($1,$2,$3,$4,$5)`,
				chunkID, kbID, docID, i, c)
			if err != nil {
				return err
			}
		}
	}

	_, err := p.store.Pool.Exec(ctx, `UPDATE kb_documents SET chunk_count=$1, status='indexed' WHERE id=$2`, len(chunks), docID)
	return err
}

// ReindexKB computes real 1024d pgvector embeddings for all chunks in a KB (or all KBs if kbID == "").
func (p *PGKnowledgeEngine) ReindexKB(ctx context.Context, kbID string) (int, error) {
	emb := p.resolveEmbedding(ctx)
	if emb == nil {
		return 0, fmt.Errorf("未配置可用的 Embedding API Key")
	}
	q := `SELECT id, content FROM kb_chunks`
	var args []any
	if kbID != "" {
		q += ` WHERE kb_id=$1`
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
	vecs, err := emb.Embed(ctx, texts)
	if err != nil {
		return 0, err
	}
	updated := 0
	for i := range ids {
		if i < len(vecs) && len(vecs[i]) == 1024 {
			_, err := p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET embedding=$2::vector WHERE id=$1`, ids[i], formatVector(vecs[i]))
			if err == nil {
				updated++
			}
		}
	}
	return updated, nil
}

// Search enforces department RBAC pre-filtering at the SQL layer with true pgvector + lexical hybrid ranking.
func (p *PGKnowledgeEngine) Search(ctx context.Context, query string, userDeptIDs []string, topK int) ([]core.KnowledgeHit, error) {
	return p.SearchScoped(ctx, query, userDeptIDs, nil, topK)
}

// SearchScoped enforces BOTH department RBAC (kb.allowed_dept_ids && userDeptIDs) AND optional Agent KB binding (kb_ids).
func (p *PGKnowledgeEngine) SearchScoped(ctx context.Context, query string, userDeptIDs []string, allowedKBIDs []string, topK int) ([]core.KnowledgeHit, error) {
	if topK <= 0 {
		topK = 5
	}
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}

	q := strings.TrimSpace(query)
	hits := make([]core.KnowledgeHit, 0)

	// 1. Try TRUE hybrid pgvector cosine similarity + lexical ranking when embedding is available
	if q != "" {
		if emb := p.resolveEmbedding(ctx); emb != nil {
			if vecs, err := emb.Embed(ctx, []string{q}); err == nil && len(vecs) == 1 && len(vecs[0]) == 1024 {
				vecStr := formatVector(vecs[0])
				sqlQ := `
					SELECT d.id, d.filename, c.content,
					       (COALESCE(1.0 - (c.embedding <=> $1::vector), 0.0) * 0.7
					        + (CASE WHEN c.content ILIKE '%' || $2 || '%' THEN 0.3 ELSE 0.0 END)
					        + ts_rank(c.tsv, plainto_tsquery('simple', $2)) * 0.2) AS score
					FROM kb_chunks c
					JOIN kb_documents d ON d.id = c.doc_id
					JOIN knowledge_bases kb ON kb.id = c.kb_id
					WHERE kb.allowed_dept_ids && $3::text[]
					  AND c.embedding IS NOT NULL
				`
				args := []any{vecStr, q, userDeptIDs}
				if len(allowedKBIDs) > 0 {
					sqlQ += ` AND kb.id = ANY($4::text[]) ORDER BY score DESC LIMIT $5`
					args = append(args, allowedKBIDs, topK)
				} else {
					sqlQ += ` ORDER BY score DESC LIMIT $4`
					args = append(args, topK)
				}
				rows, err := p.store.Pool.Query(ctx, sqlQ, args...)
				if err == nil {
					for rows.Next() {
						var h core.KnowledgeHit
						if rows.Scan(&h.DocumentID, &h.Title, &h.Content, &h.Score) == nil && h.Score > 0.22 {
							hits = append(hits, h)
						}
					}
					rows.Close()
				}
				if len(hits) > 0 {
					return hits, nil
				}
			}
		}
	}

	// 2. Full-text + ILIKE fallback (always works offline / before embeddings are backfilled)
	sqlQ := `
		SELECT d.id, d.filename, c.content,
		       (CASE WHEN c.content ILIKE '%' || $1 || '%' THEN 1.0 ELSE 0.0 END
		        + ts_rank(c.tsv, plainto_tsquery('simple', $1))) AS score
		FROM kb_chunks c
		JOIN kb_documents d ON d.id = c.doc_id
		JOIN knowledge_bases kb ON kb.id = c.kb_id
		WHERE kb.allowed_dept_ids && $2::text[]
		  AND (c.content ILIKE '%' || $1 || '%' OR c.tsv @@ plainto_tsquery('simple', $1) OR $1 = '')
	`
	args := []any{q, userDeptIDs}
	if len(allowedKBIDs) > 0 {
		sqlQ += ` AND kb.id = ANY($3::text[]) ORDER BY score DESC, c.chunk_index ASC LIMIT $4`
		args = append(args, allowedKBIDs, topK)
	} else {
		sqlQ += ` ORDER BY score DESC, c.chunk_index ASC LIMIT $3`
		args = append(args, topK)
	}

	rows, err := p.store.Pool.Query(ctx, sqlQ, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var h core.KnowledgeHit
		if err := rows.Scan(&h.DocumentID, &h.Title, &h.Content, &h.Score); err != nil {
			return nil, err
		}
		hits = append(hits, h)
	}

	// 3. Fuzzy Chinese keyword match when user asks a full natural-language sentence
	if len(hits) == 0 && len([]rune(q)) >= 2 {
		keywords := extractKeywords(q)
		for _, kw := range keywords {
			kwQ := `
				SELECT d.id, d.filename, c.content, 0.75::float8 AS score
				FROM kb_chunks c
				JOIN kb_documents d ON d.id = c.doc_id
				JOIN knowledge_bases kb ON kb.id = c.kb_id
				WHERE kb.allowed_dept_ids && $2::text[]
				  AND c.content ILIKE '%' || $1 || '%'
			`
			kwArgs := []any{kw, userDeptIDs}
			if len(allowedKBIDs) > 0 {
				kwQ += ` AND kb.id = ANY($3::text[]) LIMIT $4`
				kwArgs = append(kwArgs, allowedKBIDs, topK)
			} else {
				kwQ += ` LIMIT $3`
				kwArgs = append(kwArgs, topK)
			}
			r2, err := p.store.Pool.Query(ctx, kwQ, kwArgs...)
			if err == nil {
				for r2.Next() {
					var h core.KnowledgeHit
					if err := r2.Scan(&h.DocumentID, &h.Title, &h.Content, &h.Score); err == nil {
						hits = append(hits, h)
					}
				}
				r2.Close()
			}
			if len(hits) >= topK {
				break
			}
		}
	}

	return hits, nil
}

// PluggableDocParser routes document parsing to MarkItDown (via isolated sandbox container for PDF/Office)
// or external HTTP MinerU/Docling sidecars.
type PluggableDocParser struct {
	Driver       string
	Endpoint     string
	Sandbox      core.SandboxRuntime
	SandboxImage string
}

func (p *PluggableDocParser) Name() string {
	if p.Driver == "" {
		return "markitdown (Built-in Office/PDF Parser)"
	}
	return fmt.Sprintf("%s (Pluggable Parser)", p.Driver)
}

func (p *PluggableDocParser) ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error) {
	raw, err := io.ReadAll(content)
	if err != nil {
		return "", err
	}
	ext := strings.ToLower(filepath.Ext(filename))

	// If external MinerU or Docling endpoint is configured, forward to HTTP sidecar
	if (p.Driver == "mineru" || p.Driver == "docling") && p.Endpoint != "" {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.Endpoint, bytes.NewReader(raw))
		if err == nil {
			req.Header.Set("X-Filename", filename)
			client := &http.Client{Timeout: 60 * time.Second}
			if resp, err := client.Do(req); err == nil && resp.StatusCode == http.StatusOK {
				defer resp.Body.Close()
				b, _ := io.ReadAll(resp.Body)
				return string(b), nil
			}
		}
	}

	// For binary Office / PDF files, invoke MarkItDown inside isolated Docker sandbox container!
	if p.Sandbox != nil && (ext == ".pdf" || ext == ".docx" || ext == ".xlsx" || ext == ".pptx") {
		parseSess := "kb-parse-" + uuid.NewString()[:6]
		rel := filepath.Join("uploads", filepath.Base(filename))
		if err := p.Sandbox.UploadFile(ctx, parseSess, rel, bytes.NewReader(raw)); err == nil {
			img := p.SandboxImage
			if img == "" {
				img = "corpdock/sandbox:latest"
			}
			if rtID, err := p.Sandbox.Create(ctx, parseSess, img); err == nil {
				defer func() { _ = p.Sandbox.Destroy(context.Background(), rtID) }()
				py := fmt.Sprintf("from markitdown import MarkItDown; md = MarkItDown(); print(md.convert('/workspace/%s').text_content)", rel)
				if execRes, err := p.Sandbox.Exec(ctx, rtID, []string{"python3", "-c", py}); err == nil && execRes.ExitCode == 0 && strings.TrimSpace(execRes.Stdout) != "" {
					return strings.TrimSpace(execRes.Stdout), nil
				}
			}
		}
	}

	// Plain text / Markdown / CSV passthrough
	return string(raw), nil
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
		return nil, fmt.Errorf("embedding api key not configured; falling back to full-text index")
	}
	modelName := e.Model
	if modelName == "" {
		modelName = "text-embedding-3-small"
	}
	payload := map[string]any{"model": modelName, "input": texts}
	if e.Dims > 0 && strings.Contains(modelName, "text-embedding-3") {
		payload["dimensions"] = e.Dims
	}
	body, _ := json.Marshal(payload)
	url := strings.TrimRight(e.BaseURL, "/") + "/embeddings"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+e.APIKey)

	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("embedding api status %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	var parsed struct {
		Data []struct {
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([][]float32, len(parsed.Data))
	for i, d := range parsed.Data {
		out[i] = d.Embedding
	}
	return out, nil
}

func chunkMarkdown(md string, maxRunes int) []string {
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

func formatVector(v []float32) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, f := range v {
		if i > 0 {
			b.WriteByte(',')
		}
		fmt.Fprintf(&b, "%g", f)
	}
	b.WriteByte(']')
	return b.String()
}

func extractKeywords(q string) []string {
	terms := []string{"住宿", "报销", "餐补", "出差", "审批", "高铁", "飞机", "财务", "考勤", "采购", "制度", "发票", "税"}
	var found []string
	for _, t := range terms {
		if strings.Contains(q, t) {
			found = append(found, t)
		}
	}
	if len(found) == 0 {
		runes := []rune(q)
		if len(runes) >= 2 {
			found = append(found, string(runes[:min(4, len(runes))]))
		}
	}
	return found
}
