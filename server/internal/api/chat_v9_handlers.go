package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ==================== 1. SESSION POWER APIS (SEARCH / PATCH / DELETE / FORK / REWIND) ====================

func (s *Server) handleSearchSessions(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		s.handleListSessions(w, r)
		return
	}
	p := PrincipalFromContext(r.Context())
	sqlStr := `
		SELECT DISTINCT s.id, COALESCE(s.agent_id,''), COALESCE(a.name,''), COALESCE(s.user_id,''),
		       s.channel, s.title, s.status, COALESCE(s.pinned,FALSE), COALESCE(s.parent_session_id,''),
		       COALESCE(s.permission_mode,'default_safe'), s.created_at, s.updated_at
		FROM sessions s
		LEFT JOIN agents a ON a.id = s.agent_id
		LEFT JOIN session_events e ON e.session_id = s.id
		WHERE s.channel NOT IN ('eval', 'openai_api')
		  AND (s.title ILIKE '%' || $1 || '%' ESCAPE '\' OR e.content ILIKE '%' || $1 || '%' ESCAPE '\')
	`
	args := []any{escapeAuditLike(q)}
	if !p.IsSuperAdmin() {
		sqlStr += ` AND s.user_id = $2`
		args = append(args, p.UserID)
	}
	sqlStr += ` ORDER BY s.updated_at DESC LIMIT 50`
	rows, err := s.store.Pool.Query(r.Context(), sqlStr, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, aid, aname, uid, ch, title, status, parentID, perm string
		var pinned bool
		var created, updated time.Time
		if rows.Scan(&id, &aid, &aname, &uid, &ch, &title, &status, &pinned, &parentID, &perm, &created, &updated) == nil {
			items = append(items, map[string]any{
				"id": id, "agent_id": aid, "agent_name": aname, "user_id": uid,
				"channel": ch, "title": title, "status": status, "pinned": pinned,
				"parent_session_id": parentID, "permission_mode": perm,
				"created_at": created, "updated_at": updated,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handlePatchSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccessSession(r.Context(), id) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他员工的私密会话"})
		return
	}
	var body struct {
		Title          *string `json:"title"`
		Pinned         *bool   `json:"pinned"`
		PermissionMode *string `json:"permission_mode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Title != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE sessions SET title=$2, updated_at=NOW() WHERE id=$1`, id, strings.TrimSpace(*body.Title))
	}
	if body.Pinned != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE sessions SET pinned=$2, updated_at=NOW() WHERE id=$1`, id, *body.Pinned)
	}
	if body.PermissionMode != nil {
		p := PrincipalFromContext(r.Context())
		pm := *body.PermissionMode
		if pm == "full_access" && !p.IsDeptOrSuperAdmin() {
			s.audit(r.Context(), r, "rbac_denied", "session", id, map[string]any{"action": "enable_full_access"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "开启全权免审批模式仅限部门主管或企业超级管理员"})
			return
		}
		if pm != "full_access" {
			pm = "default_safe"
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE sessions SET permission_mode=$2, updated_at=NOW() WHERE id=$1`, id, pm)
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccessSession(r.Context(), id) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他员工的私密会话"})
		return
	}
	// Reclaim archived artifact objects in RustFS/S3 before removing session rows
	gcCount := 0
	if rows, err := s.store.Pool.Query(r.Context(), `SELECT COALESCE(object_key,'') FROM artifacts WHERE session_id=$1`, id); err == nil {
		var keys []string
		for rows.Next() {
			var k string
			if rows.Scan(&k) == nil && k != "" {
				keys = append(keys, k)
			}
		}
		rows.Close()
		if s.registry != nil && s.registry.Storage != nil {
			for _, k := range keys {
				if s.registry.Storage.Delete(r.Context(), k) == nil {
					gcCount++
				}
			}
		}
	}
	chatImgGC := s.gcStoragePrefix(r.Context(), fmt.Sprintf("chat-images/%s/", id))
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE approval_requests SET status='expired', tool_output='会话已删除，审批单自动取消', resolved_at=NOW() WHERE session_id=$1 AND status='pending'`, id)
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM artifacts WHERE session_id=$1`, id)
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM sessions WHERE id=$1`, id)
	s.audit(r.Context(), r, "delete_session", "session", id, map[string]any{"artifact_object_gc": gcCount, "chat_image_gc": chatImgGC})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id, "artifact_object_gc": gcCount, "chat_image_gc": chatImgGC})
}

func (s *Server) handleBatchDeleteSessions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		SessionIDs []string `json:"session_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的批量删除参数"})
		return
	}
	if len(body.SessionIDs) == 0 || len(body.SessionIDs) > 50 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "每次批量删除需选择 1～50 组会话"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}

	deletedIDs := make([]string, 0, len(body.SessionIDs))
	skippedForbidden := 0
	totalGC := 0

	for _, rawID := range body.SessionIDs {
		sid := strings.TrimSpace(rawID)
		if sid == "" {
			continue
		}
		var exists bool
		if err := s.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1)`, sid).Scan(&exists); err != nil || !exists {
			continue
		}
		if !s.canAccessSession(ctx, sid) {
			skippedForbidden++
			continue
		}
		if rows, err := s.store.Pool.Query(ctx, `SELECT COALESCE(object_key,'') FROM artifacts WHERE session_id=$1`, sid); err == nil {
			var keys []string
			for rows.Next() {
				var k string
				if rows.Scan(&k) == nil && k != "" {
					keys = append(keys, k)
				}
			}
			rows.Close()
			if s.registry != nil && s.registry.Storage != nil {
				for _, k := range keys {
					if s.registry.Storage.Delete(ctx, k) == nil {
						totalGC++
					}
				}
			}
		}
		totalGC += s.gcStoragePrefix(ctx, fmt.Sprintf("chat-images/%s/", sid))
		_, _ = s.store.Pool.Exec(ctx, `UPDATE approval_requests SET status='expired', tool_output='会话已删除，审批单自动取消', resolved_at=NOW() WHERE session_id=$1 AND status='pending'`, sid)
		_, _ = s.store.Pool.Exec(ctx, `DELETE FROM artifacts WHERE session_id=$1`, sid)
		if tag, err := s.store.Pool.Exec(ctx, `DELETE FROM sessions WHERE id=$1`, sid); err == nil && tag.RowsAffected() > 0 {
			deletedIDs = append(deletedIDs, sid)
		}
	}

	if len(deletedIDs) > 0 {
		s.audit(ctx, r, "batch_delete_sessions", "session", deletedIDs[0], map[string]any{
			"deleted_count":     len(deletedIDs),
			"object_gc_count":   totalGC,
			"skipped_forbidden": skippedForbidden,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                true,
		"deleted_count":     len(deletedIDs),
		"deleted_ids":       deletedIDs,
		"object_gc_count":   totalGC,
		"skipped_forbidden": skippedForbidden,
	})
}

func (s *Server) handleForkSession(w http.ResponseWriter, r *http.Request) {
	srcID := r.PathValue("id")
	if !s.canAccessSession(r.Context(), srcID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权分叉其他员工的私密会话"})
		return
	}
	var body struct {
		UpToSeq int    `json:"up_to_seq"`
		Title   string `json:"title"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	var aid, uid, ch, srcTitle, perm, pinnedInstr string
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(agent_id,''), COALESCE(user_id,'user-admin'), channel, title,
		       COALESCE(permission_mode,'default_safe'), COALESCE(pinned_instructions,'')
		FROM sessions WHERE id=$1
	`, srcID).Scan(&aid, &uid, &ch, &srcTitle, &perm, &pinnedInstr); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "源会话不存在"})
		return
	}
	newID := "sess-fork-" + uuid.NewString()[:8]
	newTitle := strings.TrimSpace(body.Title)
	if newTitle == "" {
		newTitle = "[分支] " + srcTitle
	}
	var aidPtr *string
	if strings.TrimSpace(aid) != "" {
		a := strings.TrimSpace(aid)
		aidPtr = &a
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO sessions (id, agent_id, user_id, channel, title, status, parent_session_id, permission_mode, pinned_instructions)
		VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8)
	`, newID, aidPtr, uid, ch, newTitle, srcID, perm, pinnedInstr)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	evQ := `SELECT seq, event_type, content, metadata FROM session_events WHERE session_id=$1`
	var args []any = []any{srcID}
	if body.UpToSeq > 0 {
		evQ += ` AND seq <= $2`
		args = append(args, body.UpToSeq)
	}
	evQ += ` ORDER BY seq ASC`
	copied := 0
	if rows, err := s.store.Pool.Query(r.Context(), evQ, args...); err == nil {
		for rows.Next() {
			var seq int
			var et, content string
			var meta json.RawMessage
			if rows.Scan(&seq, &et, &content, &meta) == nil {
				_, _ = s.store.Pool.Exec(r.Context(), `
					INSERT INTO session_events (id, session_id, seq, event_type, content, metadata)
					VALUES ($1,$2,$3,$4,$5,$6::jsonb)
				`, "ev-"+uuid.NewString()[:8], newID, seq, et, content, string(meta))
				copied++
			}
		}
		rows.Close()
	}
	s.reconcileSessionCompactionState(r.Context(), newID)
	s.audit(r.Context(), r, "fork_session", "session", newID, map[string]any{"parent_session_id": srcID, "copied_events": copied})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":                newID,
		"parent_session_id": srcID,
		"title":             newTitle,
		"copied_events":     copied,
	})
}

func (s *Server) handleRewindSession(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权回滚其他员工的私密会话"})
		return
	}
	var body struct {
		UpToSeq int `json:"up_to_seq"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.UpToSeq < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "up_to_seq >= 0 is required"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"id": sid, "up_to_seq": body.UpToSeq, "removed": 0})
		return
	}
	tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM session_events WHERE session_id=$1 AND seq > $2`, sid, body.UpToSeq)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.reconcileSessionCompactionState(r.Context(), sid)
	// Expire any pending HITL confirmation cards created after the rewind watermark so no ghost approvals linger.
	_, _ = s.store.Pool.Exec(r.Context(), `
		UPDATE approval_requests
		SET status='expired', tool_output='已随会话回滚自动取消', resolved_at=NOW()
		WHERE session_id=$1 AND status='pending'
		  AND created_at > COALESCE((SELECT MAX(created_at) FROM session_events WHERE session_id=$1), to_timestamp(0))
	`, sid)
	s.audit(r.Context(), r, "rewind_session", "session", sid, map[string]any{"up_to_seq": body.UpToSeq, "removed": tag.RowsAffected()})
	writeJSON(w, http.StatusOK, map[string]any{"id": sid, "up_to_seq": body.UpToSeq, "removed": tag.RowsAffected()})
}

// reconcileSessionCompactionState keeps sessions.compacted_until_seq and context_summary
// strictly consistent with the surviving session_events after fork or rewind.
func (s *Server) reconcileSessionCompactionState(ctx context.Context, sid string) {
	if s.store == nil || s.store.Pool == nil || sid == "" {
		return
	}
	var summary string
	var untilSeq int
	err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(content, ''), COALESCE((metadata->>'compacted_until_seq')::int, 0)
		FROM session_events
		WHERE session_id=$1 AND event_type='compaction'
		ORDER BY seq DESC LIMIT 1
	`, sid).Scan(&summary, &untilSeq)
	if err != nil {
		_, _ = s.store.Pool.Exec(ctx, `UPDATE sessions SET compacted_until_seq=0, context_summary='', updated_at=NOW() WHERE id=$1`, sid)
		return
	}
	_, _ = s.store.Pool.Exec(ctx, `UPDATE sessions SET compacted_until_seq=$2, context_summary=$3, updated_at=NOW() WHERE id=$1`, sid, untilSeq, summary)
}

// ==================== 2. TRACE FEEDBACK (THUMBS UP / DOWN) ====================

func (s *Server) handleTraceFeedback(w http.ResponseWriter, r *http.Request) {
	tid := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() && s.store != nil {
		var ownerID string
		err := s.store.Pool.QueryRow(r.Context(), `
			SELECT COALESCE(NULLIF(t.user_id,''), s.user_id, '')
			FROM traces t
			LEFT JOIN sessions s ON s.id = t.session_id
			WHERE t.id=$1
		`, tid).Scan(&ownerID)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "trace not found"})
			return
		}
		if ownerID != "" && ownerID != p.UserID {
			s.audit(r.Context(), r, "rbac_denied", "trace", tid, map[string]any{"action": "trace_feedback"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权评价其他员工的对话 Trace"})
			return
		}
	}
	var body struct {
		Rating string `json:"rating"` // up | down | ""
		Note   string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Rating != "up" && body.Rating != "down" && body.Rating != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "rating must be up, down, or empty"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `UPDATE traces SET feedback_rating=$2, feedback_note=$3 WHERE id=$1`, tid, body.Rating, body.Note)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "trace_feedback", "trace", tid, map[string]any{"rating": body.Rating})
	writeJSON(w, http.StatusOK, map[string]any{"id": tid, "feedback_rating": body.Rating, "feedback_note": body.Note})
}

// ==================== 3. ARTIFACT SYNTAX-HIGHLIGHT TEXT PREVIEW ====================

func (s *Server) handlePreviewArtifact(w http.ResponseWriter, r *http.Request) {
	artID := r.PathValue("id")
	var sid, fn, rp, mt, objKey string
	var sz int64
	if err := s.store.Pool.QueryRow(r.Context(),
		`SELECT session_id, filename, rel_path, mime_type, size_bytes, COALESCE(object_key,'') FROM artifacts WHERE id=$1`, artID).
		Scan(&sid, &fn, &rp, &mt, &sz, &objKey); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "artifact not found"})
		return
	}
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权预览其他员工的私密沙箱产物"})
		return
	}
	rc, err := s.registry.Sandbox.DownloadFile(r.Context(), sid, rp)
	if err != nil && objKey != "" && s.registry.Storage != nil {
		rc, _, err = s.registry.Storage.Get(r.Context(), objKey)
	}
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "artifact file missing on disk and object store"})
		return
	}
	defer rc.Close()

	ext := strings.ToLower(filepath.Ext(fn))
	if ext == ".xlsx" {
		rawXlsx, rErr := io.ReadAll(io.LimitReader(rc, 16<<20))
		if rErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "读取 Excel 失败: " + rErr.Error()})
			return
		}
		sheets, pErr := parseXLSXPreview(rawXlsx, 8, 120, 40)
		if pErr != nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"id": artID, "filename": fn, "mime_type": mt, "size_bytes": sz,
				"previewable": false, "language": "binary",
				"content": "Excel 解析预览失败（" + pErr.Error() + "），请点击下载查看。",
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"id": artID, "filename": fn, "mime_type": mt, "size_bytes": sz,
			"previewable": true, "language": "xlsx_table", "sheets": sheets, "content": "",
		})
		return
	}
	langMap := map[string]string{
		".py": "python", ".go": "go", ".ts": "typescript", ".tsx": "tsx", ".js": "javascript",
		".json": "json", ".md": "markdown", ".csv": "csv", ".html": "html", ".htm": "html",
		".yaml": "yaml", ".yml": "yaml", ".sql": "sql", ".sh": "bash", ".txt": "text", ".xml": "xml",
	}
	lang, isText := langMap[ext]
	if !isText && !strings.HasPrefix(mt, "text/") && !strings.Contains(mt, "json") {
		writeJSON(w, http.StatusOK, map[string]any{
			"id": artID, "filename": fn, "mime_type": mt, "size_bytes": sz,
			"previewable": false, "language": "binary",
			"content": "该文件为二进制格式（如 Excel/PDF/图片），请点击下载按钮查看。",
		})
		return
	}
	const maxBytes = 64 * 1024
	raw, _ := io.ReadAll(io.LimitReader(rc, maxBytes+1))
	truncated := len(raw) > maxBytes
	if truncated {
		raw = raw[:maxBytes]
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": artID, "filename": fn, "mime_type": mt, "size_bytes": sz,
		"previewable": true, "language": lang, "truncated": truncated, "content": string(raw),
	})
}

func (s *Server) handleDeleteArtifact(w http.ResponseWriter, r *http.Request) {
	artID := r.PathValue("id")
	var sid, fn, objKey string
	if err := s.store.Pool.QueryRow(r.Context(),
		`SELECT session_id, filename, COALESCE(object_key,'') FROM artifacts WHERE id=$1`, artID).
		Scan(&sid, &fn, &objKey); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "产物不存在"})
		return
	}
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他员工的私密沙箱产物"})
		return
	}
	if objKey != "" && s.registry != nil && s.registry.Storage != nil {
		_ = s.registry.Storage.Delete(r.Context(), objKey)
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM artifacts WHERE id=$1`, artID)
	s.audit(r.Context(), r, "delete_artifact", "artifact", artID, map[string]any{"filename": fn, "object_gc": objKey != ""})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": artID, "object_gc": objKey != ""})
}

// ==================== 4. EMPLOYEE PORTAL & @MENTION AUTOCOMPLETE FEED ====================

func (s *Server) handlePortalOverview(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	deptID := strings.TrimSpace(r.URL.Query().Get("dept_id"))
	var depts []string
	if !p.IsSuperAdmin() {
		depts = p.DeptChain
	} else if deptID == "" {
		depts = s.loadAllDepartmentIDs(r.Context())
	} else {
		depts = []string{deptID}
		if deptID != "dept-root" {
			depts = append(depts, "dept-root")
		}
	}

	// Mentionable docs
	docs := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT d.id, d.kb_id, kb.name, d.filename, COALESCE(d.doc_type,'document')
		FROM kb_documents d
		JOIN knowledge_bases kb ON kb.id = d.kb_id
		WHERE kb.allowed_dept_ids && $1::text[] AND COALESCE(d.doc_type,'document') <> 'faq'
		ORDER BY d.created_at DESC LIMIT 200
	`, depts); err == nil {
		for rows.Next() {
			var id, kbID, kbName, fn, dt string
			if rows.Scan(&id, &kbID, &kbName, &fn, &dt) == nil {
				docs = append(docs, map[string]any{
					"id": id, "kb_id": kbID, "kb_name": kbName, "filename": fn, "doc_type": dt,
				})
			}
		}
		rows.Close()
	}

	// Featured skills
	featuredSkills := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, slug, name, category, description, version
		FROM skills WHERE enabled=TRUE AND is_featured=TRUE
		ORDER BY featured_order ASC, updated_at DESC LIMIT 12
	`); err == nil {
		for rows.Next() {
			var id, slug, name, cat, desc, ver string
			if rows.Scan(&id, &slug, &name, &cat, &desc, &ver) == nil {
				featuredSkills = append(featuredSkills, map[string]any{
					"id": id, "slug": slug, "name": name, "category": cat, "description": desc, "version": ver,
				})
			}
		}
		rows.Close()
	}

	// Enabled commands
	cmds := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, name, description, prompt_template, kb_ids, include_files
		FROM custom_commands WHERE enabled=TRUE ORDER BY name ASC
	`); err == nil {
		for rows.Next() {
			var id, name, desc, tmpl string
			var kbIDs []string
			var inc bool
			if rows.Scan(&id, &name, &desc, &tmpl, &kbIDs, &inc) == nil {
				cmds = append(cmds, map[string]any{
					"id": id, "name": name, "description": desc, "prompt_template": tmpl,
					"kb_ids": nonNilSlice(kbIDs), "include_files": inc,
				})
			}
		}
		rows.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"docs":            docs,
		"featured_skills": featuredSkills,
		"commands":        cmds,
	})
}
