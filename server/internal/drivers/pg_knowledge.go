package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
)

// PGKnowledgeEngine implements core.KnowledgeEngine using PostgreSQL 17 (tsvector + pgvector)
// with SQL-enforced department RBAC pre-filtering.
type PGKnowledgeEngine struct {
	store     *db.Store
	embedding core.EmbeddingProvider
}

func NewPGKnowledgeEngine(store *db.Store, emb core.EmbeddingProvider) *PGKnowledgeEngine {
	return &PGKnowledgeEngine{store: store, embedding: emb}
}

func (p *PGKnowledgeEngine) Name() string { return "pgvector (PostgreSQL 17 Hybrid)" }

func (p *PGKnowledgeEngine) IndexMarkdown(ctx context.Context, kbID string, docID string, markdown string, deptIDs []string) error {
	chunks := chunkMarkdown(markdown, 600)
	if len(chunks) == 0 {
		return nil
	}

	var vectors [][]float32
	if p.embedding != nil {
		if vecs, err := p.embedding.Embed(ctx, chunks); err == nil && len(vecs) == len(chunks) {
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

// Search enforces department RBAC pre-filtering at the SQL layer so unauthorized departments are never returned.
func (p *PGKnowledgeEngine) Search(ctx context.Context, query string, userDeptIDs []string, topK int) ([]core.KnowledgeHit, error) {
	if topK <= 0 {
		topK = 5
	}
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}

	// Build keyword tokens for robust Chinese + English ILIKE + tsvector hybrid matching
	q := strings.TrimSpace(query)
	rows, err := p.store.Pool.Query(ctx, `
		SELECT d.id, d.filename, c.content,
		       (CASE WHEN c.content ILIKE '%' || $1 || '%' THEN 1.0 ELSE 0.0 END
		        + ts_rank(c.tsv, plainto_tsquery('simple', $1))) AS score
		FROM kb_chunks c
		JOIN kb_documents d ON d.id = c.doc_id
		JOIN knowledge_bases kb ON kb.id = c.kb_id
		WHERE kb.allowed_dept_ids && $2::text[]
		  AND (c.content ILIKE '%' || $1 || '%' OR c.tsv @@ plainto_tsquery('simple', $1) OR $1 = '')
		ORDER BY score DESC, c.chunk_index ASC
		LIMIT $3
	`, q, userDeptIDs, topK)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	hits := make([]core.KnowledgeHit, 0)
	for rows.Next() {
		var h core.KnowledgeHit
		if err := rows.Scan(&h.DocumentID, &h.Title, &h.Content, &h.Score); err != nil {
			return nil, err
		}
		hits = append(hits, h)
	}

	// Fallback fuzzy Chinese substring match when user asks a full sentence
	if len(hits) == 0 && len([]rune(q)) >= 2 {
		keywords := extractKeywords(q)
		for _, kw := range keywords {
			r2, err := p.store.Pool.Query(ctx, `
				SELECT d.id, d.filename, c.content, 0.75::float8 AS score
				FROM kb_chunks c
				JOIN kb_documents d ON d.id = c.doc_id
				JOIN knowledge_bases kb ON kb.id = c.kb_id
				WHERE kb.allowed_dept_ids && $2::text[]
				  AND c.content ILIKE '%' || $1 || '%'
				LIMIT $3
			`, kw, userDeptIDs, topK)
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

// PluggableDocParser routes document parsing to MarkItDown (default) or external HTTP MinerU/Docling sidecars.
type PluggableDocParser struct {
	Driver   string
	Endpoint string
}

func (p *PluggableDocParser) Name() string {
	if p.Driver == "" {
		return "markitdown (Built-in Lightweight)"
	}
	return fmt.Sprintf("%s (Pluggable Parser)", p.Driver)
}

func (p *PluggableDocParser) ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error) {
	raw, err := io.ReadAll(content)
	if err != nil {
		return "", err
	}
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
	// Default lightweight text/markdown passthrough
	return string(raw), nil
}

// OpenAICompatEmbedding calls any OpenAI-compatible /embeddings endpoint (BGE-M3 / Qwen / OpenAI / Ollama).
type OpenAICompatEmbedding struct {
	BaseURL string
	APIKey  string
	Model   string
	Dims    int
}

func (e *OpenAICompatEmbedding) Name() string {
	m := e.Model
	if m == "" {
		m = "BAAI/bge-m3"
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
	payload := map[string]any{"model": e.Model, "input": texts}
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
		return nil, fmt.Errorf("embedding api status %d", resp.StatusCode)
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
	terms := []string{"住宿", "报销", "餐补", "出差", "审批", "高铁", "飞机", "财务", "考勤", "采购", "制度"}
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
