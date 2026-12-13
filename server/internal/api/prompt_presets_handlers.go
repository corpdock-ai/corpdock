package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

// ==================== 1. FULL-SESSION ARCHIVE TO KNOWLEDGE BASE ====================

// handleArchiveSessionToKB compiles a complete multi-turn conversation (Q&A turns) into a clean
// Markdown policy/research document inside a chosen department KB and immediately re-chunks + embeds it.
func (s *Server) handleArchiveSessionToKB(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	sid := strings.TrimSpace(r.PathValue("id"))
	if sid == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少会话 ID"})
		return
	}
	if !s.canAccessSession(ctx, sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权归档其他员工的私密会话"})
		return
	}
	var body struct {
		KBID     string `json:"kb_id"`
		Filename string `json:"filename"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的请求格式"})
		return
	}
	kbID := strings.TrimSpace(body.KBID)
	if kbID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请选择要归档的目标知识库"})
		return
	}
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库写入内容"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}

	var sessTitle string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(title, '') FROM sessions WHERE id=$1`, sid).Scan(&sessTitle); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标会话"})
		return
	}

	rows, err := s.store.Pool.Query(ctx, `
		SELECT event_type, COALESCE(content,''), created_at
		FROM session_events
		WHERE session_id=$1 AND event_type IN ('user', 'message')
		ORDER BY seq ASC
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "读取会话内容失败：" + err.Error()})
		return
	}
	defer rows.Close()

	p := PrincipalFromContext(ctx)
	title := strings.TrimSpace(body.Filename)
	if title == "" {
		title = strings.TrimSpace(sessTitle)
	}
	if title == "" {
		title = fmt.Sprintf("会话沉淀-%s", time.Now().Format("2006-01-02"))
	}
	filename := title
	if !strings.HasSuffix(strings.ToLower(filename), ".md") {
		filename += ".md"
	}

	var md strings.Builder
	md.WriteString("# " + strings.TrimSuffix(filename, ".md") + "\n\n")
	md.WriteString(fmt.Sprintf("> 归档来源：企坞智能对话（`%s`） · 归档人：%s（%s） · 时间：%s\n\n",
		sid, firstNonEmptyStr(p.DisplayName, p.Username, p.UserID), p.DepartmentName, time.Now().Format("2006-01-02 15:04")))

	turnNum := 0
	for rows.Next() {
		var et, content string
		var ts time.Time
		if rows.Scan(&et, &content, &ts) != nil {
			continue
		}
		trimmed := strings.TrimSpace(content)
		if trimmed == "" {
			continue
		}
		if et == "user" {
			turnNum++
			md.WriteString(fmt.Sprintf("## 第 %d 轮提问\n\n%s\n\n", turnNum, trimmed))
		} else {
			md.WriteString(fmt.Sprintf("### AI 整理回复\n\n%s\n\n", trimmed))
		}
	}
	if turnNum == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "该会话暂无可归档的问答内容"})
		return
	}

	fullContent := md.String()
	docID := "doc-" + uuid.NewString()[:8]
	summary := fmt.Sprintf("归档自 %d 轮企业 AI 对话（%s），已自动切片并入库可检索。", turnNum, strings.TrimSuffix(filename, ".md"))
	_, err = s.store.Pool.Exec(ctx, `
		INSERT INTO kb_documents (id, kb_id, filename, doc_type, parser_used, raw_markdown, char_count, summary, tags, owner_name, status)
		VALUES ($1, $2, $3, 'session_archive', 'session-transcript', $4, $5, $6, ARRAY['会话沉淀'], $7, 'ready')
	`, docID, kbID, filename, fullContent, len([]rune(fullContent)), summary, firstNonEmptyStr(p.DisplayName, p.Username))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "写入知识库文档失败：" + err.Error()})
		return
	}

	chunkCnt := 0
	if s.registry != nil {
		if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
			if cnt, rErr := pgk.RechunkDocument(ctx, kbID, docID, 0, 0, ""); rErr == nil {
				chunkCnt = cnt
			}
		}
	}
	s.audit(ctx, r, "archive_session_to_kb", "kb_document", docID, map[string]any{
		"session_id": sid, "kb_id": kbID, "filename": filename, "turns": turnNum, "chunk_count": chunkCnt,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":          true,
		"document_id": docID,
		"kb_id":       kbID,
		"filename":    filename,
		"turns":       turnNum,
		"chunk_count": chunkCnt,
	})
}

func firstNonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

// ==================== 2. DEPARTMENT-SCOPED TEAM PROMPT PRESETS ====================

func (s *Server) handleListPromptPresets(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"items": []any{}})
		return
	}
	p := PrincipalFromContext(ctx)
	var (
		q    string
		args []any
	)
	if p.IsSuperAdmin() {
		q = `
			SELECT id, title, category, description, prompt, allowed_dept_ids,
			       created_by, created_by_name, use_count, created_at, updated_at
			FROM team_prompt_presets
			ORDER BY use_count DESC, updated_at DESC
			LIMIT 120
		`
	} else {
		q = `
			SELECT id, title, category, description, prompt, allowed_dept_ids,
			       created_by, created_by_name, use_count, created_at, updated_at
			FROM team_prompt_presets
			WHERE created_by = $1 OR allowed_dept_ids && $2::text[]
			ORDER BY use_count DESC, updated_at DESC
			LIMIT 120
		`
		args = []any{p.UserID, p.DeptChain}
	}
	rows, err := s.store.Pool.Query(ctx, q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "查询团队模板库失败：" + err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, title, cat, desc, prompt, createdBy, createdByName string
		var depts []string
		var useCnt int
		var createdAt, updatedAt time.Time
		if rows.Scan(&id, &title, &cat, &desc, &prompt, &depts, &createdBy, &createdByName, &useCnt, &createdAt, &updatedAt) == nil {
			canDelete := p.IsSuperAdmin() || createdBy == p.UserID
			items = append(items, map[string]any{
				"id":               id,
				"title":            title,
				"category":         cat,
				"description":      desc,
				"prompt":           prompt,
				"allowed_dept_ids": depts,
				"created_by":       createdBy,
				"created_by_name":  createdByName,
				"use_count":        useCnt,
				"can_delete":       canDelete,
				"created_at":       createdAt,
				"updated_at":       updatedAt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

func (s *Server) handleCreatePromptPreset(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		Title          string   `json:"title"`
		Category       string   `json:"category"`
		Description    string   `json:"description"`
		Prompt         string   `json:"prompt"`
		AllowedDeptIDs []string `json:"allowed_dept_ids"`
		Scope          string   `json:"scope"` // company | dept | personal
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的模板格式"})
		return
	}
	title := strings.TrimSpace(body.Title)
	prompt := strings.TrimSpace(body.Prompt)
	if title == "" || prompt == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "模板标题与指令内容不能为空"})
		return
	}
	if len([]rune(title)) > 80 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "模板标题不能超过 80 字"})
		return
	}
	if len(prompt) > 8192 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指令内容不能超过 8 KiB"})
		return
	}
	cat := strings.TrimSpace(body.Category)
	if cat == "" {
		cat = "团队常用"
	}
	p := PrincipalFromContext(ctx)
	var depts []string
	switch strings.ToLower(strings.TrimSpace(body.Scope)) {
	case "company":
		if !p.IsSuperAdmin() {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "发布全公司共享模板仅限企业超级管理员，部门员工可发布至本部门或个人"})
			return
		}
		depts = []string{"dept-root"}
	case "personal":
		depts = []string{}
	default:
		if len(body.AllowedDeptIDs) > 0 && p.IsSuperAdmin() {
			depts = body.AllowedDeptIDs
		} else if p.DepartmentID != "" {
			depts = []string{p.DepartmentID}
		} else {
			depts = []string{"dept-root"}
		}
	}

	id := "tpl-" + uuid.NewString()[:8]
	authorName := firstNonEmptyStr(p.DisplayName, p.Username, p.UserID)
	if s.store != nil && s.store.Pool != nil {
		if _, err := s.store.Pool.Exec(ctx, `
			INSERT INTO team_prompt_presets (id, title, category, description, prompt, allowed_dept_ids, created_by, created_by_name)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		`, id, title, cat, strings.TrimSpace(body.Description), prompt, depts, p.UserID, authorName); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "保存团队模板失败：" + err.Error()})
			return
		}
	}
	s.audit(ctx, r, "create_prompt_preset", "prompt_preset", id, map[string]any{
		"title": title, "category": cat, "allowed_dept_ids": depts,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":               id,
		"title":            title,
		"category":         cat,
		"description":      strings.TrimSpace(body.Description),
		"prompt":           prompt,
		"allowed_dept_ids": depts,
		"created_by":       p.UserID,
		"created_by_name":  authorName,
		"use_count":        0,
		"can_delete":       true,
	})
}

func (s *Server) handleUsePromptPreset(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" || s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE team_prompt_presets SET use_count = use_count + 1, updated_at = NOW() WHERE id = $1`, id)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
}

func (s *Server) handleDeletePromptPreset(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少模板 ID"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
		return
	}
	p := PrincipalFromContext(ctx)
	var owner string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(created_by,'') FROM team_prompt_presets WHERE id=$1`, id).Scan(&owner); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到该模板"})
		return
	}
	if !p.IsSuperAdmin() && owner != p.UserID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅模板创建人或企业超级管理员可删除该模板"})
		return
	}
	_, _ = s.store.Pool.Exec(ctx, `DELETE FROM team_prompt_presets WHERE id=$1`, id)
	s.audit(ctx, r, "delete_prompt_preset", "prompt_preset", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}
