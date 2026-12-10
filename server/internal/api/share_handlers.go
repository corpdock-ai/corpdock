package api

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/google/uuid"
)

type rawSessionEvent struct {
	Seq       int
	EventType string
	Content   string
	Metadata  json.RawMessage
	CreatedAt time.Time
}

// ShareSnapshotItem is a sanitized, immutable item exposed by read-only public share links.
// Raw tool arguments, sandbox stdout, credentials, and internal IDs are NEVER included.
type ShareSnapshotItem struct {
	Role      string           `json:"role"` // user | assistant | tools_summary
	Content   string           `json:"content"`
	Tools     []string         `json:"tools,omitempty"`
	Citations []map[string]any `json:"citations,omitempty"`
	Timestamp string           `json:"timestamp,omitempty"`
}

func GenerateShareToken() (string, error) {
	buf := make([]byte, 18)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return "sh_" + hex.EncodeToString(buf), nil
}

// SanitizeShareSnapshot builds a clean, leak-free read-only snapshot from raw session_events.
func SanitizeShareSnapshot(events []rawSessionEvent, includeTools bool) []ShareSnapshotItem {
	items := make([]ShareSnapshotItem, 0, len(events))
	var pendingTools []string
	seenTool := map[string]bool{}

	for _, ev := range events {
		ts := ""
		if !ev.CreatedAt.IsZero() {
			ts = ev.CreatedAt.Format(time.RFC3339)
		}
		switch ev.EventType {
		case "user":
			if strings.TrimSpace(ev.Content) == "" {
				continue
			}
			pendingTools = nil
			seenTool = map[string]bool{}
			cleanUser, _ := gov.RedactSensitiveText(ev.Content)
			items = append(items, ShareSnapshotItem{
				Role:      "user",
				Content:   cleanUser,
				Timestamp: ts,
			})
		case "tool_call":
			if includeTools && strings.TrimSpace(ev.Content) != "" && !seenTool[ev.Content] {
				seenTool[ev.Content] = true
				pendingTools = append(pendingTools, ev.Content)
			}
		case "message":
			if strings.TrimSpace(ev.Content) == "" {
				continue
			}
			var meta map[string]any
			_ = json.Unmarshal(ev.Metadata, &meta)
			var cleanCits []map[string]any
			if rawCits, ok := meta["citations"].([]any); ok {
				for _, c := range rawCits {
					if cm, ok := c.(map[string]any); ok {
						cleanCits = append(cleanCits, map[string]any{
							"index":        cm["index"],
							"title":        cm["title"],
							"kb_name":      cm["kb_name"],
							"heading_path": cm["heading_path"],
							"match_type":   cm["match_type"],
						})
					}
				}
			}
			cleanAssistant, _ := gov.RedactSensitiveText(ev.Content)
			item := ShareSnapshotItem{
				Role:      "assistant",
				Content:   cleanAssistant,
				Citations: cleanCits,
				Timestamp: ts,
			}
			if includeTools && len(pendingTools) > 0 {
				item.Tools = append([]string(nil), pendingTools...)
			}
			pendingTools = nil
			seenTool = map[string]bool{}
			items = append(items, item)
		}
	}
	return items
}

func (s *Server) handleCreateSessionShare(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权分享其他员工的私密会话"})
		return
	}
	var body struct {
		Title        string `json:"title"`
		IncludeTools bool   `json:"include_tools"`
		ExpiresDays  int    `json:"expires_days"` // 0 = never
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}

	var sessTitle, agentName string
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(NULLIF(s.title,''), '企坞 AI 分析报告'), COALESCE(a.name, '企坞通用企业智能体')
		FROM sessions s
		LEFT JOIN agents a ON a.id = s.agent_id
		WHERE s.id=$1
	`, sid).Scan(&sessTitle, &agentName); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "会话不存在"})
		return
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = sessTitle
	}

	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT seq, event_type, content, COALESCE(metadata, '{}'::jsonb), created_at
		FROM session_events WHERE session_id=$1 ORDER BY seq ASC
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	rawEvs := make([]rawSessionEvent, 0)
	for rows.Next() {
		var ev rawSessionEvent
		if rows.Scan(&ev.Seq, &ev.EventType, &ev.Content, &ev.Metadata, &ev.CreatedAt) == nil {
			rawEvs = append(rawEvs, ev)
		}
	}

	snapshot := SanitizeShareSnapshot(rawEvs, body.IncludeTools)
	if len(snapshot) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "该会话暂无可分享的对话内容"})
		return
	}
	snapJSON, _ := json.Marshal(snapshot)
	token, err := GenerateShareToken()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "生成分享令牌失败"})
		return
	}
	var expiresAt *time.Time
	if body.ExpiresDays > 0 {
		t := time.Now().Add(time.Duration(body.ExpiresDays) * 24 * time.Hour)
		expiresAt = &t
	}
	p := PrincipalFromContext(r.Context())
	id := "shr-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO session_shares (id, token, session_id, created_by, title, agent_name, snapshot_json, include_tools, expires_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
	`, id, token, sid, p.UserID, title, agentName, string(snapJSON), body.IncludeTools, expiresAt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_session_share", "session", sid, map[string]any{
		"share_id": id, "token": token, "expires_days": body.ExpiresDays, "include_tools": body.IncludeTools,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":            id,
		"token":         token,
		"share_path":    "/share/" + token,
		"title":         title,
		"include_tools": body.IncludeTools,
		"expires_at":    expiresAt,
		"message_count": len(snapshot),
	})
}

func (s *Server) handleListSessionShares(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("id")
	if !s.canAccessSession(r.Context(), sid) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他员工的会话分享记录"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, token, title, include_tools, view_count, expires_at, revoked, created_at
		FROM session_shares WHERE session_id=$1 ORDER BY created_at DESC LIMIT 20
	`, sid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, token, title string
		var incTools, revoked bool
		var views int64
		var exp *time.Time
		var created time.Time
		if rows.Scan(&id, &token, &title, &incTools, &views, &exp, &revoked, &created) == nil {
			items = append(items, map[string]any{
				"id": id, "token": token, "share_path": "/share/" + token,
				"title": title, "include_tools": incTools, "view_count": views,
				"expires_at": exp, "revoked": revoked, "created_at": created,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleRevokeSessionShare(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.PathValue("token"))
	p := PrincipalFromContext(r.Context())
	var creator string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT created_by FROM session_shares WHERE token=$1`, token).Scan(&creator); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "分享链接不存在"})
		return
	}
	if !p.IsSuperAdmin() && creator != p.UserID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅分享创建者或企业超管可吊销该链接"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE session_shares SET revoked=TRUE WHERE token=$1`, token)
	s.audit(r.Context(), r, "revoke_session_share", "session_share", token, nil)
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "revoked": true})
}

func (s *Server) handleGetPublicShare(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.PathValue("token"))
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing share token"})
		return
	}
	var id, title, agentName, authorName, deptName string
	var snapRaw json.RawMessage
	var incTools, revoked bool
	var views int64
	var expiresAt *time.Time
	var createdAt time.Time
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT sh.id, sh.title, sh.agent_name, COALESCE(u.display_name, sh.created_by), COALESCE(d.name,'总公司（全员）'),
		       sh.snapshot_json, sh.include_tools, sh.view_count, sh.expires_at, sh.revoked, sh.created_at
		FROM session_shares sh
		LEFT JOIN users u ON u.id = sh.created_by
		LEFT JOIN departments d ON d.id = u.department_id
		WHERE sh.token=$1
	`, token).Scan(&id, &title, &agentName, &authorName, &deptName, &snapRaw, &incTools, &views, &expiresAt, &revoked, &createdAt)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "该分享链接不存在或已被删除"})
		return
	}
	if revoked {
		writeJSON(w, http.StatusGone, map[string]string{"error": "该分享链接已被创建者或企业管理员吊销"})
		return
	}
	if expiresAt != nil && expiresAt.Before(time.Now()) {
		writeJSON(w, http.StatusGone, map[string]string{"error": "该分享链接已超过有效期"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE session_shares SET view_count = view_count + 1 WHERE id=$1`, id)

	var items []ShareSnapshotItem
	_ = json.Unmarshal(snapRaw, &items)
	writeJSON(w, http.StatusOK, map[string]any{
		"token":           token,
		"title":           title,
		"agent_name":      agentName,
		"author_name":     authorName,
		"department_name": deptName,
		"include_tools":   incTools,
		"view_count":      views + 1,
		"expires_at":      expiresAt,
		"created_at":      createdAt,
		"items":           items,
	})
}
