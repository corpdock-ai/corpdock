package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/jackc/pgx/v5"
)

type kbChunkRevisionItem struct {
	ID           string    `json:"id"`
	Version      int       `json:"version_num"`
	Content      string    `json:"content"`
	Enabled      bool      `json:"enabled"`
	EditedBy     string    `json:"edited_by"`
	EditedByName string    `json:"edited_by_name"`
	CreatedAt    time.Time `json:"created_at"`
}

func (s *Server) handleListKBChunkRevisions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID, chunkID := r.PathValue("id"), r.PathValue("chunkId")
	if !PrincipalFromContext(ctx).IsDeptOrSuperAdmin() || !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看该切片的历史版本"})
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 50 {
		limit = 10
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}
	var content string
	var enabled bool
	var total int
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT c.content, c.enabled, (SELECT COUNT(*) FROM kb_chunk_revisions r WHERE r.chunk_id=c.id)
		FROM kb_chunks c WHERE c.id=$1 AND c.kb_id=$2
	`, chunkID, kbID).Scan(&content, &enabled, &total); err != nil {
		writeChunkEditError(w, err)
		return
	}
	rows, err := s.store.Pool.Query(ctx, `
		SELECT r.id, r.version_num, r.content, r.enabled, r.edited_by, r.edited_by_name, r.created_at
		FROM kb_chunk_revisions r JOIN kb_chunks c ON c.id=r.chunk_id
		WHERE c.id=$1 AND c.kb_id=$2 ORDER BY r.version_num DESC LIMIT $3 OFFSET $4
	`, chunkID, kbID, limit, offset)
	if err != nil {
		writeChunkEditError(w, err)
		return
	}
	defer rows.Close()
	items := make([]kbChunkRevisionItem, 0)
	for rows.Next() {
		var item kbChunkRevisionItem
		if err := rows.Scan(&item.ID, &item.Version, &item.Content, &item.Enabled, &item.EditedBy, &item.EditedByName, &item.CreatedAt); err != nil {
			writeChunkEditError(w, err)
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		writeChunkEditError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "content": content, "enabled": enabled})
}

func (s *Server) handleUpdateChunk(w http.ResponseWriter, r *http.Request) {
	if !s.canAccessKB(r.Context(), r.PathValue("id")) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库切片"})
		return
	}
	var edit drivers.ChunkEdit
	if err := json.NewDecoder(r.Body).Decode(&edit); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	s.applyChunkEdit(w, r, edit, "update_kb_chunk")
}

func (s *Server) handleRollbackKBChunkRevision(w http.ResponseWriter, r *http.Request) {
	if !PrincipalFromContext(r.Context()).IsDeptOrSuperAdmin() || !s.canAccessKB(r.Context(), r.PathValue("id")) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权回滚该切片"})
		return
	}
	var edit drivers.ChunkEdit
	if err := json.NewDecoder(r.Body).Decode(&edit); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	edit.RevisionID = r.PathValue("revId")
	s.applyChunkEdit(w, r, edit, "rollback_kb_chunk_revision")
}

func (s *Server) applyChunkEdit(w http.ResponseWriter, r *http.Request, edit drivers.ChunkEdit, action string) {
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	ctx := r.Context()
	principal := PrincipalFromContext(ctx)
	kbID, chunkID := r.PathValue("id"), r.PathValue("chunkId")
	changed, err := pgk.EditChunkWithRevision(ctx, kbID, chunkID, edit, principal.UserID, principal.DisplayName)
	if err != nil {
		writeChunkEditError(w, err)
		return
	}
	if changed {
		details := map[string]any{"kb_id": kbID, "revision_id": edit.RevisionID}
		if edit.Enabled != nil && edit.RevisionID == "" {
			details["enabled"] = *edit.Enabled
		}
		s.audit(ctx, r, action, "kb_chunk", chunkID, details)
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": chunkID, "status": "updated", "changed": changed})
}

func writeChunkEditError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "切片或历史版本不存在", "code": "chunk_not_found"})
	case errors.Is(err, drivers.ErrChunkConflict):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "切片已被修改，请刷新后重试", "code": "chunk_conflict"})
	case errors.Is(err, drivers.ErrChunkEmbedding):
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "重新计算切片向量失败，原内容已保留", "code": "chunk_embedding_failed"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "切片操作失败", "code": "chunk_operation_failed"})
	}
}
