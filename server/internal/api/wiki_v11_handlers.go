package api

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== v1.1.0 DUAL-SOURCE LIVING WIKI CENTER APIs ====================

func (s *Server) wikiEngine() *drivers.WikiEngine {
	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	return drivers.NewWikiEngine(s.store, s.vault, pgk, s.registry.Sandbox, s.cfg.SandboxImage, s.registry.Storage)
}

func (s *Server) handleListWikiSpaces(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	q := `
		SELECT id, name, slug, description, source_type, COALESCE(kb_id,''), code_repo_name,
		       code_object_key, code_local_path, granularity, auto_generate, status, progress_note,
		       (SELECT COUNT(*) FROM wiki_pages p WHERE p.space_id = wiki_spaces.id) AS page_cnt,
		       last_generated_at, allowed_dept_ids, created_at, updated_at
		FROM wiki_spaces
	`
	var qArgs []any
	if !p.IsSuperAdmin() {
		q += ` WHERE allowed_dept_ids && $1::text[]`
		qArgs = append(qArgs, p.DeptChain)
	}
	q += ` ORDER BY updated_at DESC`
	rows, err := s.store.Pool.Query(r.Context(), q, qArgs...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]drivers.WikiSpace, 0)
	for rows.Next() {
		var sp drivers.WikiSpace
		if rows.Scan(&sp.ID, &sp.Name, &sp.Slug, &sp.Description, &sp.SourceType, &sp.KBID, &sp.CodeRepoName,
			&sp.CodeObjectKey, &sp.CodeLocalPath, &sp.Granularity, &sp.AutoGenerate, &sp.Status, &sp.ProgressNote,
			&sp.PageCount, &sp.LastGeneratedAt, &sp.AllowedDeptIDs, &sp.CreatedAt, &sp.UpdatedAt) == nil {
			items = append(items, sp)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateWikiSpace(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可创建企业 Wiki 空间"})
		return
	}
	var body struct {
		Name           string   `json:"name"`
		Slug           string   `json:"slug"`
		Description    string   `json:"description"`
		SourceType     string   `json:"source_type"` // kb | code | manual
		KBID           string   `json:"kb_id"`
		CodeRepoName   string   `json:"code_repo_name"`
		Granularity    string   `json:"granularity"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Wiki 空间名称不能为空"})
		return
	}
	if body.SourceType == "" {
		body.SourceType = "kb"
	}
	if body.Granularity == "" {
		body.Granularity = "standard"
	}
	scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
	if scopeErr != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	id := "wiki-" + uuid.NewString()[:8]
	slug := strings.TrimSpace(body.Slug)
	if slug == "" {
		slug = id
	}
	var kbPtr any = nil
	if strings.TrimSpace(body.KBID) != "" {
		trimmedKB := strings.TrimSpace(body.KBID)
		if !s.canAccessKB(r.Context(), trimmedKB) {
			s.audit(r.Context(), r, "rbac_denied", "knowledge_base", trimmedKB, map[string]any{"action": "bind_wiki_space_kb"})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权绑定该受限知识库创建 Wiki 空间"})
			return
		}
		kbPtr = trimmedKB
	}
	if body.SourceType == "code" && strings.TrimSpace(body.CodeRepoName) == "" {
		body.CodeRepoName = body.Name
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO wiki_spaces (id, name, slug, description, source_type, kb_id, code_repo_name, granularity, status, progress_note, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'idle','已创建，待生成 Wiki 页面',$9)
	`, id, strings.TrimSpace(body.Name), slug, strings.TrimSpace(body.Description), body.SourceType, kbPtr, strings.TrimSpace(body.CodeRepoName), body.Granularity, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_wiki_space", "wiki_space", id, map[string]any{"source_type": body.SourceType, "kb_id": body.KBID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "slug": slug, "name": strings.TrimSpace(body.Name), "source_type": body.SourceType})
}

func (s *Server) handleDeleteWikiSpace(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() || !s.canAccessWikiSpace(r.Context(), id) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除该企业 Wiki 空间"})
		return
	}
	var codeObjKey string
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(code_object_key,'') FROM wiki_spaces WHERE id=$1`, id).Scan(&codeObjKey)
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM wiki_spaces WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	gcCount := 0
	if codeObjKey != "" && s.registry != nil && s.registry.Storage != nil {
		if s.registry.Storage.Delete(r.Context(), codeObjKey) == nil {
			gcCount++
		}
	}
	gcCount += s.gcStoragePrefix(r.Context(), fmt.Sprintf("wiki/code-repos/%s/", id))
	gcCount += s.gcStoragePrefix(r.Context(), fmt.Sprintf("wiki/exports/%s/", id))
	s.audit(r.Context(), r, "delete_wiki_space", "wiki_space", id, map[string]any{"object_gc_count": gcCount})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id, "object_gc_count": gcCount})
}

// handleUploadWikiCodeZip uploads a private codebase .zip into ObjectStore (RustFS/S3) for Private DeepWiki generation.
func (s *Server) handleUploadWikiCodeZip(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该 Wiki 空间上传代码包"})
		return
	}
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请使用 multipart/form-data 上传代码仓 .zip 包"})
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file 字段必填"})
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, 64<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取上传代码包失败"})
		return
	}
	digests, _, err := drivers.ExtractCodeDigestFromZip(data)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	cleanName := filepath.Base(header.Filename)
	repoName := strings.TrimSuffix(cleanName, filepath.Ext(cleanName))
	if rn := strings.TrimSpace(r.FormValue("repo_name")); rn != "" {
		repoName = rn
	}
	key := fmt.Sprintf("wiki/code-repos/%s/%s", spaceID, cleanName)
	meta, err := s.registry.Storage.Put(r.Context(), key, bytes.NewReader(data), int64(len(data)), "application/zip")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "归档代码包到对象存储失败: " + err.Error()})
		return
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		UPDATE wiki_spaces
		SET source_type='code', code_repo_name=$2, code_object_key=$3,
		    progress_note=$4, updated_at=NOW()
		WHERE id=$1
	`, spaceID, repoName, meta.Key, fmt.Sprintf("已归档私有代码包 %s（扫描到 %d 个源码文件），可立即生成 DeepWiki", cleanName, len(digests)))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "upload_wiki_code_zip", "wiki_space", spaceID, map[string]any{"object_key": meta.Key, "files": len(digests)})
	writeJSON(w, http.StatusOK, map[string]any{
		"space_id":         spaceID,
		"repo_name":        repoName,
		"object_key":       meta.Key,
		"storage_provider": meta.Provider,
		"source_files":     len(digests),
		"size_bytes":       len(data),
	})
}

func (s *Server) handleGenerateWiki(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权触发该 Wiki 空间生成"})
		return
	}
	var body struct {
		Force       bool   `json:"force"`
		Granularity string `json:"granularity"`
		Async       bool   `json:"async"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Async {
		p := PrincipalFromContext(r.Context())
		job, attached, err := s.startOrAttachAsyncJob(r.Context(), "wiki_generate", spaceID, p.DisplayName, "queued", "已在后台启动 Living Wiki 合成任务（刷新页面不影响执行）...")
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		if !attached {
			go func(jobID, sid string, force bool, gran string) {
				defer s.recoverAsyncJob(jobID, "wiki_generate")
				bgCtx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
				defer cancel()
				res, runErr := s.wikiEngine().GenerateWikiWithProgress(bgCtx, sid, force, gran, func(pct int, stage, msg string) {
					s.updateAsyncJobProgress(jobID, pct, stage, msg)
				})
				s.finishAsyncJob(jobID, res, runErr)
			}(job.ID, spaceID, body.Force, body.Granularity)
		}
		writeJSON(w, http.StatusAccepted, map[string]any{
			"async":    true,
			"attached": attached,
			"job":      job,
		})
		return
	}
	res, err := s.wikiEngine().GenerateWiki(r.Context(), spaceID, body.Force, body.Granularity)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "generate_wiki", "wiki_space", spaceID, map[string]any{
		"mode": res.ModeUsed, "created": res.PagesCreated, "updated": res.PagesUpdated, "skipped": res.PagesSkipped,
	})
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleGetWikiGenerateStatus(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该 Wiki 生成状态"})
		return
	}
	job, ok := s.getLatestAsyncJob(r.Context(), "wiki_generate", spaceID)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"running": false, "job": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"running": job.Status == "running" || job.Status == "queued",
		"job":     job,
	})
}

func (s *Server) handleListWikiPages(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权访问该 Wiki 空间"})
		return
	}
	pages, err := s.wikiEngine().ListPages(r.Context(), spaceID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": pages, "total": len(pages)})
}

func (s *Server) handleCreateWikiPage(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权在该 Wiki 空间创建页面"})
		return
	}
	p := PrincipalFromContext(r.Context())
	var body struct {
		Title      string `json:"title"`
		Slug       string `json:"slug"`
		ParentSlug string `json:"parent_slug"`
		PageType   string `json:"page_type"`
		Summary    string `json:"summary"`
		ContentMD  string `json:"content_md"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Title) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "页面标题不能为空"})
		return
	}
	if body.PageType == "" {
		body.PageType = "concept"
	}
	if strings.TrimSpace(body.ContentMD) == "" {
		body.ContentMD = "# " + strings.TrimSpace(body.Title) + "\n\n"
	}
	slug := strings.TrimSpace(body.Slug)
	if slug == "" {
		slug = "page-" + uuid.NewString()[:6]
	}
	id := "wp-" + uuid.NewString()[:8]
	outbound := drivers.ExtractWikiLinks(body.ContentMD)
	mc := drivers.CountMermaidBlocks(body.ContentMD)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO wiki_pages (id, space_id, slug, parent_slug, title, page_type, summary, content_md, mermaid_count, outbound_links, is_human_edited, last_edit_source, last_editor, revision, sort_order)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,'user',$11,1,100)
	`, id, spaceID, slug, body.ParentSlug, strings.TrimSpace(body.Title), body.PageType, strings.TrimSpace(body.Summary), body.ContentMD, mc, outbound, p.DisplayName)
	if err != nil {
		if strings.Contains(err.Error(), "23505") || strings.Contains(strings.ToLower(err.Error()), "duplicate key") {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "该空间内已存在相同页面标识 (slug): " + slug})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE wiki_spaces SET page_count=(SELECT COUNT(*) FROM wiki_pages WHERE space_id=$1), updated_at=NOW() WHERE id=$1`, spaceID)
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "slug": slug, "title": strings.TrimSpace(body.Title)})
}

func (s *Server) handleGetWikiPage(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权阅读该 Wiki 页面"})
		return
	}
	pageID := r.PathValue("pageId")
	page, err := s.wikiEngine().GetPage(r.Context(), spaceID, pageID)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (s *Server) handleUpdateWikiPage(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权编辑该 Wiki 页面"})
		return
	}
	pageID := r.PathValue("pageId")
	var body struct {
		Title     string `json:"title"`
		Summary   string `json:"summary"`
		ContentMD string `json:"content_md"`
		Editor    string `json:"editor"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	p := PrincipalFromContext(r.Context())
	editor := strings.TrimSpace(p.DisplayName)
	if editor == "" {
		editor = p.UserID
	}
	updated, err := s.wikiEngine().SavePageEdit(r.Context(), spaceID, pageID, body.Title, body.Summary, body.ContentMD, "user", editor)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "edit_wiki_page", "wiki_page", pageID, map[string]any{"revision": updated.Revision})
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteWikiPage(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该 Wiki 页面"})
		return
	}
	pageID := r.PathValue("pageId")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM wiki_pages WHERE id=$1 AND space_id=$2`, pageID, spaceID)
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE wiki_spaces SET page_count=(SELECT COUNT(*) FROM wiki_pages WHERE space_id=$1), updated_at=NOW() WHERE id=$1`, spaceID)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": pageID})
}

func (s *Server) handleListWikiRevisions(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该 Wiki 历史版本"})
		return
	}
	pageID := r.PathValue("pageId")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, page_id, space_id, revision, title, summary, content_md, edit_source, editor, created_at
		FROM wiki_revisions
		WHERE page_id=$1 AND space_id=$2
		ORDER BY revision DESC LIMIT 50
	`, pageID, spaceID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]drivers.WikiRevision, 0)
	for rows.Next() {
		var rv drivers.WikiRevision
		if rows.Scan(&rv.ID, &rv.PageID, &rv.SpaceID, &rv.Revision, &rv.Title, &rv.Summary, &rv.ContentMD, &rv.EditSource, &rv.Editor, &rv.CreatedAt) == nil {
			items = append(items, rv)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleRestoreWikiRevision(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权回滚该 Wiki 页面"})
		return
	}
	pageID := r.PathValue("pageId")
	var body struct {
		Revision int    `json:"revision"`
		Editor   string `json:"editor"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Revision <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "revision is required"})
		return
	}
	p := PrincipalFromContext(r.Context())
	editor := strings.TrimSpace(p.DisplayName)
	if editor == "" {
		editor = p.UserID
	}
	restored, err := s.wikiEngine().RestorePageRevision(r.Context(), spaceID, pageID, body.Revision, editor)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "restore_wiki_revision", "wiki_page", pageID, map[string]any{"from_revision": body.Revision, "new_revision": restored.Revision})
	writeJSON(w, http.StatusOK, restored)
}

func (s *Server) handleWikiLint(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权巡检该 Wiki 空间"})
		return
	}
	pages, err := s.wikiEngine().ListPages(r.Context(), spaceID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	staleNote := ""
	var kbID *string
	var lastGen *time.Time
	if s.store.Pool.QueryRow(r.Context(), `SELECT kb_id, last_generated_at FROM wiki_spaces WHERE id=$1`, spaceID).Scan(&kbID, &lastGen) == nil && kbID != nil && *kbID != "" && lastGen != nil {
		var newerDocs int
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM kb_documents WHERE kb_id=$1 AND doc_type <> 'wiki_sync' AND created_at > $2`, *kbID, *lastGen).Scan(&newerDocs)
		if newerDocs > 0 {
			staleNote = fmt.Sprintf("绑定知识库中有 %d 篇文档在最近一次 Wiki 生成后新增，建议点击「一键增量刷新」同步最新内容", newerDocs)
		}
	}
	rep := drivers.EvaluateWikiLint(spaceID, pages, staleNote)
	if strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("format")), "csv") {
		s.audit(r.Context(), r, "export_wiki_lint", "wiki_space", spaceID, map[string]any{
			"health_score": rep.HealthScore, "issues": len(rep.Issues),
		})
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-wiki-lint-%s.csv\"", sanitizeDownloadFilename(spaceID)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buildWikiLintCSV(rep))
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func buildWikiLintCSV(rep drivers.WikiLintReport) []byte {
	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"空间ID", "健康评分", "严重级别", "问题类型", "涉及页面", "目标链接", "详细说明"})
	if len(rep.Issues) == 0 {
		_ = cw.Write(sanitizeCSVRow([]string{
			rep.SpaceID, fmt.Sprintf("%d", rep.HealthScore), "info", "healthy", "", "", "所有页面链接完整、无孤立节点、架构图齐全",
		}))
	} else {
		for _, iss := range rep.Issues {
			_ = cw.Write(sanitizeCSVRow([]string{
				rep.SpaceID, fmt.Sprintf("%d", rep.HealthScore), iss.Severity, iss.Kind, iss.PageTitle, iss.Target, iss.Message,
			}))
		}
	}
	cw.Flush()
	return buf.Bytes()
}

func (s *Server) handleSyncWikiToKB(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权同步该 Wiki 空间"})
		return
	}
	var body struct {
		KBID string `json:"kb_id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if strings.TrimSpace(body.KBID) == "" {
		var boundKB *string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT kb_id FROM wiki_spaces WHERE id=$1`, spaceID).Scan(&boundKB)
		if boundKB != nil {
			body.KBID = *boundKB
		}
	}
	if strings.TrimSpace(body.KBID) == "" {
		body.KBID = "kb-company"
	}
	if !s.canAccessKB(r.Context(), body.KBID) {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_base", body.KBID, map[string]any{"action": "sync_wiki_to_kb", "space_id": spaceID})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权同步写入目标知识库"})
		return
	}
	// Prevent visibility-widening exfiltration: non-super_admin cannot sync a dept-restricted Wiki into a wider KB (e.g. dept-root).
	if p := PrincipalFromContext(r.Context()); !p.IsSuperAdmin() {
		var wikiDepts, kbDepts []string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(allowed_dept_ids, ARRAY['dept-root']::text[]) FROM wiki_spaces WHERE id=$1`, spaceID).Scan(&wikiDepts)
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(allowed_dept_ids, ARRAY['dept-root']::text[]) FROM knowledge_bases WHERE id=$1`, body.KBID).Scan(&kbDepts)
		wikiSet := make(map[string]bool, len(wikiDepts))
		for _, d := range wikiDepts {
			wikiSet[d] = true
		}
		if !wikiSet["dept-root"] {
			for _, td := range kbDepts {
				if td == "dept-root" || !wikiSet[td] {
					s.audit(r.Context(), r, "rbac_denied", "wiki_space", spaceID, map[string]any{"action": "sync_wiki_widening", "target_kb": body.KBID})
					writeJSON(w, http.StatusForbidden, map[string]string{"error": "禁止将部门受限 Wiki 同步至可见范围更广的知识库（防止跨部门越权泄密）"})
					return
				}
			}
		}
	}
	cnt, err := s.wikiEngine().SyncWikiToKB(r.Context(), spaceID, body.KBID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "sync_wiki_to_kb", "wiki_space", spaceID, map[string]any{"kb_id": body.KBID, "pages_synced": cnt})
	writeJSON(w, http.StatusOK, map[string]any{"space_id": spaceID, "kb_id": body.KBID, "pages_synced": cnt})
}

func (s *Server) handleExportWikiZip(w http.ResponseWriter, r *http.Request) {
	spaceID := r.PathValue("id")
	if !s.canAccessWikiSpace(r.Context(), spaceID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权导出该 Wiki 空间"})
		return
	}
	var sp drivers.WikiSpace
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT id, name, slug, description FROM wiki_spaces WHERE id=$1`, spaceID).
		Scan(&sp.ID, &sp.Name, &sp.Slug, &sp.Description); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "wiki space not found"})
		return
	}
	pages, err := s.wikiEngine().ListPages(r.Context(), spaceID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	zipBytes, err := drivers.BuildWikiExportZip(sp, pages)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Archive export bundle snapshot into RustFS/S3 ObjectStore automatically!
	objKey := ""
	if s.registry.Storage != nil {
		key := fmt.Sprintf("wiki/exports/%s/%s-%s.zip", sp.ID, sp.Slug, time.Now().Format("20060102-150405"))
		if meta, err := s.registry.Storage.Put(r.Context(), key, bytes.NewReader(zipBytes), int64(len(zipBytes)), "application/zip"); err == nil {
			objKey = meta.Key
		}
	}
	if objKey != "" {
		w.Header().Set("X-CorpDock-Object-Key", objKey)
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s-wiki.zip\"", sanitizeDownloadFilename(sp.Slug)))
	_, _ = w.Write(zipBytes)
}

func (s *Server) handleGetWikiPlugins(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='wiki_plugins'`).Scan(&raw); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"provider": "builtin", "deepwiki_external_enabled": false, "deepwiki_base_url": "http://127.0.0.1:8001", "default_granularity": "standard", "auto_mermaid": true,
		})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

func (s *Server) handleUpdateWikiPlugins(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if rawURL, ok := body["deepwiki_base_url"].(string); ok && strings.TrimSpace(rawURL) != "" {
		if err := security.ValidateServiceEndpointURL(rawURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	raw, _ := json.Marshal(body)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('wiki_plugins', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(raw))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_wiki_plugins", "system_settings", "wiki_plugins", body)
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved"})
}
