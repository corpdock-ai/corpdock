package drivers

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
)

var (
	ErrChunkConflict  = errors.New("chunk changed; reload before editing")
	ErrChunkEmbedding = errors.New("chunk embedding failed")
)

// ChunkEdit carries optional changes and the state observed by the editor.
type ChunkEdit struct {
	Content         *string `json:"content"`
	Enabled         *bool   `json:"enabled"`
	ExpectedContent *string `json:"expected_content"`
	ExpectedEnabled *bool   `json:"expected_enabled"`
	RevisionID      string  `json:"-"`
}

// EditChunkWithRevision updates only this chunk and atomically records its previous state.
// Embedding runs before the transaction to keep the current chunk searchable while waiting for the model.
func (p *PGKnowledgeEngine) EditChunkWithRevision(ctx context.Context, kbID, chunkID string, edit ChunkEdit, editorID, editorName string) (bool, error) {
	var currentContent, chunkType, contextHeader string
	var currentEnabled bool
	if err := p.store.Pool.QueryRow(ctx, `
		SELECT content, enabled, COALESCE(chunk_type,'text'), COALESCE(context_header,'')
		FROM kb_chunks WHERE id=$1 AND kb_id=$2
	`, chunkID, kbID).Scan(&currentContent, &currentEnabled, &chunkType, &contextHeader); err != nil {
		return false, err
	}
	if (edit.ExpectedContent != nil && *edit.ExpectedContent != currentContent) ||
		(edit.ExpectedEnabled != nil && *edit.ExpectedEnabled != currentEnabled) {
		return false, ErrChunkConflict
	}

	content, enabled := currentContent, currentEnabled
	if edit.RevisionID != "" {
		if err := p.store.Pool.QueryRow(ctx, `
			SELECT r.content, r.enabled FROM kb_chunk_revisions r
			JOIN kb_chunks c ON c.id=r.chunk_id
			WHERE r.id=$1 AND r.chunk_id=$2 AND c.kb_id=$3
		`, edit.RevisionID, chunkID, kbID).Scan(&content, &enabled); err != nil {
			return false, err
		}
	} else {
		// Empty content is the legacy request for toggling a chunk without editing its text.
		if edit.Content != nil && strings.TrimSpace(*edit.Content) != "" {
			content = *edit.Content
		}
		if edit.Enabled != nil {
			enabled = *edit.Enabled
		}
	}
	contentChanged := content != currentContent
	if !contentChanged && enabled == currentEnabled {
		return false, nil
	}

	var vector *string
	if contentChanged && chunkType != "parent" && strings.TrimSpace(content) != "" {
		emb := p.resolveEmbeddingForKB(ctx, p.LoadKBConfig(ctx, kbID))
		if emb == nil {
			return false, ErrChunkEmbedding
		}
		text := content
		if contextHeader != "" && !strings.HasPrefix(text, contextHeader) {
			text = contextHeader + "\n" + text
		}
		vecs, err := emb.Embed(ctx, []string{text})
		if err != nil || len(vecs) != 1 || len(vecs[0]) != 1024 {
			return false, ErrChunkEmbedding
		}
		encoded := formatVector(vecs[0])
		vector = &encoded
	}

	tx, err := p.store.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	// The conditional update acquires the row lock and rejects intervening edits or moves.
	// Parent containers have no vector. A state-only change keeps the existing vector.
	tag, err := tx.Exec(ctx, `
		UPDATE kb_chunks
		SET content=$3, enabled=$4, embedding=CASE WHEN $5 THEN $6::vector ELSE embedding END
		WHERE id=$1 AND kb_id=$2 AND content=$7 AND enabled=$8
		  AND COALESCE(chunk_type,'text')=$9 AND COALESCE(context_header,'')=$10
	`, chunkID, kbID, content, enabled, contentChanged, vector, currentContent, currentEnabled, chunkType, contextHeader)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() != 1 {
		return false, ErrChunkConflict
	}
	if _, err = tx.Exec(ctx, `
		INSERT INTO kb_chunk_revisions (id, chunk_id, version_num, content, enabled, edited_by, edited_by_name)
		VALUES ($1,$2,(SELECT COALESCE(MAX(version_num),0)+1 FROM kb_chunk_revisions WHERE chunk_id=$2),$3,$4,$5,$6)
	`, uuid.NewString(), chunkID, currentContent, currentEnabled, editorID, editorName); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}
