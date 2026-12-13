package api

import (
	"encoding/json"
	"net/http"
	"strings"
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
	skippedForbidden := 0
	var freedBytes int64

	for _, rawID := range body.ArtifactIDs {
		artID := strings.TrimSpace(rawID)
		if artID == "" {
			continue
		}
		var sid, objKey string
		var sz int64
		if err := s.store.Pool.QueryRow(ctx, `
			SELECT session_id, COALESCE(object_key,''), COALESCE(size_bytes,0)
			FROM artifacts WHERE id = $1
		`, artID).Scan(&sid, &objKey, &sz); err != nil {
			continue
		}
		if !s.canAccessSession(ctx, sid) {
			skippedForbidden++
			continue
		}
		if objKey != "" && s.registry != nil && s.registry.Storage != nil {
			_ = s.registry.Storage.Delete(ctx, objKey)
		}
		if _, err := s.store.Pool.Exec(ctx, `DELETE FROM artifacts WHERE id = $1`, artID); err == nil {
			deletedIDs = append(deletedIDs, artID)
			freedBytes += sz
		}
	}

	if len(deletedIDs) > 0 {
		s.audit(ctx, r, "batch_delete_artifacts", "artifact", deletedIDs[0], map[string]any{
			"deleted_count":     len(deletedIDs),
			"freed_bytes":       freedBytes,
			"skipped_forbidden": skippedForbidden,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                true,
		"deleted_count":     len(deletedIDs),
		"deleted_ids":       deletedIDs,
		"freed_bytes":       freedBytes,
		"skipped_forbidden": skippedForbidden,
	})
}
