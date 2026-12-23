package drivers

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

// VectorEligibleSQL applies to kb_chunks aliased as c. Uncaptioned image
// placeholders, disabled chunks and parent containers have no search vector.
const VectorEligibleSQL = `c.enabled AND COALESCE(c.chunk_type,'text') <> 'parent'
	AND NOT (c.chunk_type IS NOT DISTINCT FROM 'image' AND c.content LIKE '%开启视觉 VLM 模型后可自动解析%')`

type vectorTarget struct {
	id      string
	content string
	header  string
}

// ReindexKB always resolves each KB's own embedding model, even for a full rebuild.
func (p *PGKnowledgeEngine) ReindexKB(ctx context.Context, kbID string) (int, error) {
	if kbID != "" {
		return p.reindexVectors(ctx, kbID, false)
	}
	rows, err := p.store.Pool.Query(ctx, `SELECT id FROM knowledge_bases ORDER BY id`)
	if err != nil {
		return 0, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	total := 0
	var failures []error
	for _, id := range ids {
		n, err := p.reindexVectors(ctx, id, false)
		total += n
		if err != nil {
			failures = append(failures, fmt.Errorf("%s: %w", id, err))
		}
		if ctx.Err() != nil {
			break
		}
	}
	return total, errors.Join(failures...)
}

// FillMissingVectors only processes gaps within a specific knowledge base.
func (p *PGKnowledgeEngine) FillMissingVectors(ctx context.Context, kbID string) (int, error) {
	if strings.TrimSpace(kbID) == "" {
		return 0, errors.New("请指定要补齐向量的知识库")
	}
	return p.reindexVectors(ctx, kbID, true)
}

func (p *PGKnowledgeEngine) reindexVectors(ctx context.Context, kbID string, onlyMissing bool) (int, error) {
	var modelID, priorModel string
	err := p.store.Pool.QueryRow(ctx, `SELECT COALESCE(embedding_model_id,''), COALESCE(embedding_model,'') FROM knowledge_bases WHERE id=$1`, kbID).Scan(&modelID, &priorModel)
	if err != nil {
		return 0, err
	}
	rows, err := p.store.Pool.Query(ctx, `SELECT c.id,c.content,COALESCE(c.context_header,'')
		FROM kb_chunks c WHERE c.kb_id=$1 AND `+VectorEligibleSQL+` AND (NOT $2::boolean OR c.embedding IS NULL) ORDER BY c.id`, kbID, onlyMissing)
	if err != nil {
		return 0, err
	}
	targets, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (vectorTarget, error) {
		var t vectorTarget
		err := row.Scan(&t.id, &t.content, &t.header)
		return t, err
	})
	if err != nil || len(targets) == 0 {
		return 0, err
	}
	emb := p.resolveEmbeddingForKB(ctx, KBFullConfig{ID: kbID, EmbeddingModelID: modelID})
	if emb == nil {
		return 0, errors.New("知识库的向量模型不可用，请检查模型配置")
	}
	model := priorModel
	if provider, ok := emb.(*OpenAICompatEmbedding); ok {
		model = provider.Model
		if model == "" {
			model = "text-embedding-3-small"
		}
	}
	if onlyMissing && priorModel != model {
		var existing bool
		if err := p.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM kb_chunks c WHERE c.kb_id=$1 AND c.embedding IS NOT NULL AND `+VectorEligibleSQL+`)`, kbID).Scan(&existing); err != nil {
			return 0, err
		}
		if existing {
			return 0, errors.New("向量模型已变更，请重建本库全部向量")
		}
	}
	texts := make([]string, len(targets))
	for i, t := range targets {
		texts[i] = t.content
		if t.header != "" && !strings.HasPrefix(t.content, t.header) {
			texts[i] = t.header + "\n" + t.content
		}
	}
	vectors, err := embedBatchedSafe(ctx, emb, texts, 32)
	if err != nil {
		return 0, fmt.Errorf("生成向量失败（%d/%d），原索引已保留: %w", len(vectors), len(targets), err)
	}
	if len(vectors) != len(targets) {
		return 0, fmt.Errorf("向量数量不足（%d/%d），原索引已保留", len(vectors), len(targets))
	}

	// Keep the write transaction short and refuse stale or partial replacements.
	tx, err := p.store.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE knowledge_bases SET embedding_model=$2, embedding_dimensions=1024, updated_at=NOW()
		WHERE id=$1 AND COALESCE(embedding_model_id,'')=$3 AND COALESCE(embedding_model,'')=$4`, kbID, model, modelID, priorModel)
	if err != nil {
		return 0, err
	}
	if tag.RowsAffected() != 1 {
		return 0, errors.New("知识库配置已更新，请重试")
	}
	for from := 0; from < len(targets); from += 128 {
		batch := &pgx.Batch{}
		for i := from; i < min(from+128, len(targets)); i++ {
			t := targets[i]
			batch.Queue(`UPDATE kb_chunks AS c SET embedding=$2::vector
				WHERE c.id=$1 AND c.kb_id=$3 AND c.content=$4 AND COALESCE(c.context_header,'')=$5
				AND (NOT $6::boolean OR c.embedding IS NULL) AND `+VectorEligibleSQL,
				t.id, formatVector(vectors[i]), kbID, t.content, t.header, onlyMissing)
		}
		results := tx.SendBatch(ctx, batch)
		for range batch.Len() {
			tag, err := results.Exec()
			if err != nil {
				_ = results.Close()
				return 0, err
			}
			if tag.RowsAffected() != 1 {
				_ = results.Close()
				return 0, errors.New("切片已经更新，原索引已保留，请重试")
			}
		}
		if err := results.Close(); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return len(targets), nil
}
