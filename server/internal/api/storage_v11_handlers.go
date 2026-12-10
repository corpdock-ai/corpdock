package api

import (
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// isActiveWebContent returns true for MIME types or file extensions capable of executing active scripts
// if rendered inline on the CorpDock origin (preventing Stored XSS via inline=1 downloads).
func isActiveWebContent(contentType, key string) bool {
	ct := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	switch {
	case ct == "text/html",
		ct == "application/xhtml+xml",
		ct == "image/svg+xml",
		strings.Contains(ct, "svg"),
		strings.Contains(ct, "javascript"),
		strings.Contains(ct, "ecmascript"),
		ct == "text/xml",
		ct == "application/xml":
		return true
	}
	switch strings.ToLower(filepath.Ext(key)) {
	case ".html", ".htm", ".xhtml", ".svg", ".svgz", ".js", ".mjs", ".cjs", ".xml", ".swf":
		return true
	}
	return false
}

// ==================== OBJECT STORAGE CENTER APIs (RUSTFS / S3 / OSS / COS / R2 / LOCAL) ====================

func (s *Server) dynamicObjectStore() *drivers.DynamicObjectStore {
	if s.registry == nil || s.registry.Storage == nil {
		return nil
	}
	if d, ok := s.registry.Storage.(*drivers.DynamicObjectStore); ok {
		return d
	}
	return nil
}

func (s *Server) handleGetStorageSettings(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	cfg := ds.LoadSettings(r.Context())
	hasSecret := cfg.SecretKeyEnc != "" || ds.ResolveSecretKey(cfg) != ""

	healthErr := ""
	healthy := true
	if err := ds.HealthCheck(r.Context()); err != nil {
		healthy = false
		healthErr = err.Error()
	}

	var totalObjects int
	var totalBytes int64
	prefixCounts := map[string]int{"kb-docs": 0, "artifacts": 0, "skills": 0, "wiki": 0, "other": 0}
	if objs, err := ds.List(r.Context(), "", 1000); err == nil {
		for _, o := range objs {
			if strings.HasPrefix(o.Key, "_health/") {
				continue
			}
			totalObjects++
			totalBytes += o.Size
			switch {
			case strings.HasPrefix(o.Key, "kb-docs/"):
				prefixCounts["kb-docs"]++
			case strings.HasPrefix(o.Key, "artifacts/"):
				prefixCounts["artifacts"]++
			case strings.HasPrefix(o.Key, "skills/"):
				prefixCounts["skills"]++
			case strings.HasPrefix(o.Key, "wiki/"):
				prefixCounts["wiki"]++
			default:
				prefixCounts["other"]++
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"settings": map[string]any{
			"provider":         cfg.Provider,
			"endpoint":         cfg.Endpoint,
			"region":           cfg.Region,
			"bucket":           cfg.Bucket,
			"access_key":       cfg.AccessKey,
			"has_secret_key":   hasSecret,
			"use_ssl":          cfg.UseSSL,
			"force_path_style": cfg.ForcePathStyle,
			"path_prefix":      cfg.PathPrefix,
			"local_root":       cfg.LocalRoot,
			"console_url":      cfg.ConsoleURL,
		},
		"active_driver": ds.Name(),
		"healthy":       healthy,
		"health_error":  healthErr,
		"stats": map[string]any{
			"total_objects": totalObjects,
			"total_bytes":   totalBytes,
			"by_prefix":     prefixCounts,
		},
		"presets": drivers.StorageProviderPresets(),
	})
}

func (s *Server) handleUpdateStorageSettings(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	var body drivers.ObjectStorageConfig
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	prev := ds.LoadSettings(r.Context())
	if strings.TrimSpace(body.Provider) == "" {
		body.Provider = prev.Provider
	}
	if strings.TrimSpace(body.Bucket) == "" && body.Provider != "local" {
		body.Bucket = "corpdock"
	}
	if strings.TrimSpace(body.LocalRoot) == "" {
		body.LocalRoot = prev.LocalRoot
	}
	if strings.TrimSpace(body.PathPrefix) != "" {
		if strings.HasPrefix(body.PathPrefix, "/") || strings.Contains(body.PathPrefix, "..") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "path_prefix 必须是相对路径且不能包含 .."})
			return
		}
	}
	if err := ds.ValidateConfig(body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	// Preserve existing encrypted secret if caller did not enter a new one
	if strings.TrimSpace(body.SecretKeyPlain) != "" {
		enc, err := s.vault.Encrypt(strings.TrimSpace(body.SecretKeyPlain))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "encrypt secret key failed"})
			return
		}
		body.SecretKeyEnc = enc
	} else {
		body.SecretKeyEnc = prev.SecretKeyEnc
	}
	body.SecretKeyPlain = ""

	raw, _ := json.Marshal(body)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('object_storage', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(raw))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	reloadErr := ds.Reload(r.Context())
	s.audit(r.Context(), r, "update_object_storage", "system_settings", "object_storage", map[string]any{
		"provider": body.Provider, "endpoint": body.Endpoint, "bucket": body.Bucket,
	})
	resp := map[string]any{
		"status":        "saved",
		"active_driver": ds.Name(),
		"provider":      body.Provider,
	}
	if reloadErr != nil {
		resp["warning"] = reloadErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleTestStorage(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	var body drivers.ObjectStorageConfig
	_ = json.NewDecoder(r.Body).Decode(&body)
	saved := ds.LoadSettings(r.Context())
	if strings.TrimSpace(body.Provider) == "" {
		body = saved
	} else {
		if body.SecretKeyPlain == "" {
			body.SecretKeyEnc = saved.SecretKeyEnc
		}
		if body.LocalRoot == "" {
			body.LocalRoot = saved.LocalRoot
		}
	}
	if err := ds.ValidateConfig(body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok": false, "provider": body.Provider, "error": err.Error(),
		})
		return
	}
	cand, err := ds.BuildStore(body)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "provider": body.Provider, "error": err.Error(),
		})
		return
	}
	latencyMs, err := drivers.ProbeObjectStore(r.Context(), cand)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "provider": body.Provider, "driver": cand.Name(),
			"latency_ms": latencyMs, "error": err.Error(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "provider": body.Provider, "driver": cand.Name(),
		"latency_ms": latencyMs,
		"message":    fmt.Sprintf("读写与一致性探针通过（%s，延迟 %dms）", cand.Name(), latencyMs),
	})
}

func (s *Server) handleListStorageObjects(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	prefix := strings.TrimSpace(r.URL.Query().Get("prefix"))
	items, err := ds.List(r.Context(), prefix, 500)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "items": []any{}})
		return
	}
	filtered := make([]any, 0, len(items))
	var totalBytes int64
	for _, o := range items {
		if strings.HasPrefix(o.Key, "_health/") {
			continue
		}
		totalBytes += o.Size
		filtered = append(filtered, o)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"provider":    ds.Provider(),
		"driver":      ds.Name(),
		"prefix":      prefix,
		"total":       len(filtered),
		"total_bytes": totalBytes,
		"items":       filtered,
	})
}

func (s *Server) handleUploadStorageObject(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart form"})
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file is required"})
		return
	}
	defer file.Close()
	prefix := strings.Trim(strings.TrimSpace(r.FormValue("prefix")), "/")
	if prefix == "" {
		prefix = "uploads"
	}
	baseName := filepath.Base(strings.ReplaceAll(strings.TrimSpace(header.Filename), "\\", "/"))
	if baseName == "" || baseName == "." || baseName == ".." {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "非法文件名"})
		return
	}
	key, keyErr := drivers.SanitizeObjectKey(prefix + "/" + baseName)
	if keyErr != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "非法对象存储路径: " + keyErr.Error()})
		return
	}
	const maxUploadBytes = 64 << 20
	if header.Size > maxUploadBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "单次上传文件不得超过 64 MiB"})
		return
	}
	meta, err := ds.Put(r.Context(), key, io.LimitReader(file, maxUploadBytes+1), header.Size, header.Header.Get("Content-Type"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "upload_storage_object", "object_storage", meta.Key, map[string]any{"size": meta.Size, "provider": meta.Provider})
	writeJSON(w, http.StatusCreated, meta)
}

func (s *Server) handleDownloadStorageObject(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key query parameter is required"})
		return
	}
	if strings.Contains(key, "..") || strings.Contains(key, "\\") || strings.ContainsAny(key, "\r\n\x00") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "非法对象路径"})
		return
	}
	rc, meta, err := ds.Get(r.Context(), key)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "object not found: " + err.Error()})
		return
	}
	defer rc.Close()
	ct := strings.TrimSpace(meta.ContentType)
	if ct == "" || ct == "application/octet-stream" {
		if guessed := mime.TypeByExtension(filepath.Ext(meta.Key)); guessed != "" {
			ct = guessed
		}
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	active := isActiveWebContent(ct, meta.Key)
	if active {
		w.Header().Set("Content-Type", "application/octet-stream")
	} else if ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if r.URL.Query().Get("inline") != "1" || active {
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filepath.Base(meta.Key)))
	} else {
		w.Header().Set("Cache-Control", "public, max-age=86400")
	}
	_, _ = io.Copy(w, rc)
}

func (s *Server) handleDeleteStorageObject(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key is required"})
		return
	}
	cleanKey, keyErr := drivers.SanitizeObjectKey(key)
	if keyErr != nil || strings.ContainsAny(key, "\r\n\x00") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "非法对象路径"})
		return
	}
	if err := ds.Delete(r.Context(), cleanKey); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_storage_object", "object_storage", cleanKey, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": cleanKey})
}

// handleMigrateStorage copies all objects from the current store to a target S3/OSS/COS/RustFS/Local backend
// and optionally activates the target backend in one click.
func (s *Server) handleMigrateStorage(w http.ResponseWriter, r *http.Request) {
	ds := s.dynamicObjectStore()
	if ds == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "object storage driver not initialized"})
		return
	}
	var body struct {
		Target         drivers.ObjectStorageConfig `json:"target"`
		Prefix         string                      `json:"prefix"`
		SwitchOnFinish bool                        `json:"switch_on_finish"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Target.Provider == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "target storage config is required"})
		return
	}
	saved := ds.LoadSettings(r.Context())
	if body.Target.SecretKeyPlain == "" {
		body.Target.SecretKeyEnc = saved.SecretKeyEnc
	}
	if body.Target.LocalRoot == "" {
		body.Target.LocalRoot = saved.LocalRoot
	}
	if err := ds.ValidateConfig(body.Target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "目标存储配置校验未通过: " + err.Error()})
		return
	}
	dst, err := ds.BuildStore(body.Target)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "初始化目标存储失败: " + err.Error()})
		return
	}
	if _, err := drivers.ProbeObjectStore(r.Context(), dst); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "目标存储连通性验证失败，已中止迁移: " + err.Error()})
		return
	}
	rep, err := drivers.MigrateObjects(r.Context(), ds, dst, body.Prefix)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	switched := false
	if body.SwitchOnFinish && rep.FailedCount == 0 {
		if body.Target.SecretKeyPlain != "" {
			if enc, err := s.vault.Encrypt(body.Target.SecretKeyPlain); err == nil {
				body.Target.SecretKeyEnc = enc
			}
		}
		body.Target.SecretKeyPlain = ""
		raw, _ := json.Marshal(body.Target)
		_, _ = s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at) VALUES ('object_storage', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
		`, string(raw))
		_ = ds.Reload(r.Context())
		switched = true
	}
	s.audit(r.Context(), r, "migrate_object_storage", "object_storage", body.Target.Provider, map[string]any{
		"migrated": rep.MigratedCount, "failed": rep.FailedCount, "switched": switched,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"report":   rep,
		"switched": switched,
		"active":   ds.Name(),
	})
}
