package api

import (
	"context"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

type sandboxWorkspaceInspector interface {
	ListWorkspaceFiles(ctx context.Context, sessionID string) ([]drivers.SandboxWorkspaceFile, int, int64, error)
	CleanWorkspaceDir(ctx context.Context, sessionID string) (int, int64, error)
}

func (s *Server) handleListSessionSandboxFiles(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	if strings.TrimSpace(sessionID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing session id"})
		return
	}
	if !s.canAccessExistingSession(r.Context(), sessionID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权访问该会话的沙箱文件"})
		return
	}
	if s.registry == nil || s.registry.Sandbox == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"session_id":     sessionID,
			"files":          []any{},
			"total_count":    0,
			"total_bytes":    int64(0),
			"sandbox_driver": "none",
		})
		return
	}
	inspector, ok := s.registry.Sandbox.(sandboxWorkspaceInspector)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"session_id":     sessionID,
			"files":          []any{},
			"total_count":    0,
			"total_bytes":    int64(0),
			"sandbox_driver": s.registry.Sandbox.Name(),
		})
		return
	}
	files, totalCount, totalBytes, err := inspector.ListWorkspaceFiles(r.Context(), sessionID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if files == nil {
		files = []drivers.SandboxWorkspaceFile{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"session_id":     sessionID,
		"files":          files,
		"total_count":    totalCount,
		"total_bytes":    totalBytes,
		"sandbox_driver": s.registry.Sandbox.Name(),
	})
}

func (s *Server) handleDownloadSessionSandboxFile(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	relPath := r.URL.Query().Get("path")
	if strings.TrimSpace(sessionID) == "" || relPath == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "session id and path are required"})
		return
	}
	if slices.Contains(strings.Split(filepath.ToSlash(relPath), "/"), "..") || strings.ContainsRune(relPath, '\x00') {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sandbox path"})
		return
	}
	if !s.canAccessExistingSession(r.Context(), sessionID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权下载该会话的沙箱文件"})
		return
	}
	if s.registry == nil || s.registry.Sandbox == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "sandbox runtime unavailable"})
		return
	}
	rc, err := s.registry.Sandbox.DownloadFile(r.Context(), sessionID, relPath)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "sandbox file not found"})
		return
	}
	defer rc.Close()

	baseName := filepath.Base(relPath)
	if baseName == "." || baseName == "/" || baseName == "" {
		baseName = "download.bin"
	}
	mt := mime.TypeByExtension(filepath.Ext(baseName))
	if mt == "" {
		mt = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mt)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(baseName)))
	if _, err := io.Copy(w, rc); err != nil {
		// A partial response must be reported as a failed transfer by the client.
		panic(http.ErrAbortHandler)
	}
}

func (s *Server) handleCleanSessionSandboxFiles(w http.ResponseWriter, r *http.Request) {
	sessionID := r.PathValue("id")
	if strings.TrimSpace(sessionID) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing session id"})
		return
	}
	if !s.canAccessExistingSession(r.Context(), sessionID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权清理该会话的沙箱文件"})
		return
	}
	if s.runHub != nil && s.runHub.Status(sessionID).Running {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "会话正在运行，请结束当前任务后再清理沙箱文件"})
		return
	}
	if s.registry == nil || s.registry.Sandbox == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":        "cleaned",
			"session_id":    sessionID,
			"removed_files": 0,
			"freed_bytes":   int64(0),
		})
		return
	}
	inspector, ok := s.registry.Sandbox.(sandboxWorkspaceInspector)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":        "cleaned",
			"session_id":    sessionID,
			"removed_files": 0,
			"freed_bytes":   int64(0),
		})
		return
	}
	removed, freed, err := inspector.CleanWorkspaceDir(r.Context(), sessionID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "clean_session_sandbox", "session", sessionID, map[string]any{
		"removed_files": removed,
		"freed_bytes":   freed,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"status":        "cleaned",
		"session_id":    sessionID,
		"removed_files": removed,
		"freed_bytes":   freed,
	})
}
