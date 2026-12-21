package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

func (s *Server) handleBatchDeleteArtifacts(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		ArtifactIDs []string `json:"artifact_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的批量删除参数"})
		return
	}
	if len(body.ArtifactIDs) == 0 || len(body.ArtifactIDs) > 50 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "每次批量删除需选择 1～50 个产件"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}

	deletedIDs := make([]string, 0, len(body.ArtifactIDs))
	skippedForbidden, skippedFailed := 0, 0
	var freedBytes int64
	var failedKeys []string
	seen := make(map[string]bool)
	for _, rawID := range body.ArtifactIDs {
		artID := strings.TrimSpace(rawID)
		if artID == "" || seen[artID] {
			continue
		}
		seen[artID] = true
		item, err := s.deleteArtifactRecord(ctx, artID)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			continue
		case errors.Is(err, errDeleteForbidden):
			skippedForbidden++
			continue
		case err != nil:
			skippedFailed++
			continue
		}
		deletedIDs = append(deletedIDs, artID)
		cleanupCtx, cancel := deletionCleanupContext(ctx)
		cleanup := s.cleanDeletedArtifactObjects(cleanupCtx, []string{item.ObjectKey})
		cancel()
		if cleanup.Deleted > 0 {
			freedBytes += item.Size
		}
		failedKeys = append(failedKeys, cleanup.Failed...)
	}
	if len(deletedIDs) > 0 {
		auditCtx, cancel := deletionCleanupContext(ctx)
		defer cancel()
		s.audit(auditCtx, r, "batch_delete_artifacts", "artifact", deletedIDs[0], map[string]any{
			"deleted_count": len(deletedIDs), "freed_bytes": freedBytes,
			"skipped_forbidden": skippedForbidden, "skipped_failed": skippedFailed, "object_gc_failed_keys": failedKeys,
		})
	}
	status := http.StatusOK
	if skippedFailed > 0 && len(deletedIDs) == 0 {
		status = http.StatusInternalServerError
	}
	writeJSON(w, status, map[string]any{
		"ok": skippedFailed == 0, "deleted_count": len(deletedIDs), "deleted_ids": deletedIDs,
		"freed_bytes": freedBytes, "skipped_forbidden": skippedForbidden,
		"skipped_failed": skippedFailed, "object_gc_failed": len(failedKeys),
	})
}
