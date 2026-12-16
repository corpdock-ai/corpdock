package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/google/uuid"
)

// apiKeyRateLimiter enforces per-key 1-minute sliding-window RPM throttling in memory.
type apiKeyRateLimiter struct {
	mu      sync.Mutex
	buckets map[string][]time.Time
}

func newAPIKeyRateLimiter() *apiKeyRateLimiter {
	return &apiKeyRateLimiter{buckets: make(map[string][]time.Time)}
}

func (l *apiKeyRateLimiter) Allow(keyID string, rpm int) bool {
	ok, _, _ := l.AllowWithInfo(keyID, rpm)
	return ok
}

const maxRateLimitBuckets = 4096

func (l *apiKeyRateLimiter) pruneLocked(cutoff time.Time) {
	if len(l.buckets) < 256 {
		return
	}
	for k, list := range l.buckets {
		active := false
		for _, ts := range list {
			if ts.After(cutoff) {
				active = true
				break
			}
		}
		if !active {
			delete(l.buckets, k)
		}
	}
	for len(l.buckets) >= maxRateLimitBuckets {
		for k := range l.buckets {
			delete(l.buckets, k)
			if len(l.buckets) < maxRateLimitBuckets*3/4 {
				break
			}
		}
	}
}

func (l *apiKeyRateLimiter) AllowWithInfo(keyID string, rpm int) (allowed bool, remaining int, resetSec int) {
	if l == nil || rpm <= 0 {
		return true, 0, 0
	}
	now := time.Now()
	cutoff := now.Add(-time.Minute)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.pruneLocked(cutoff)
	prev := l.buckets[keyID]
	kept := prev[:0]
	for _, ts := range prev {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= rpm {
		l.buckets[keyID] = kept
		wait := int(time.Until(kept[0].Add(time.Minute)).Seconds()) + 1
		if wait < 1 {
			wait = 1
		}
		return false, 0, wait
	}
	kept = append(kept, now)
	l.buckets[keyID] = kept
	rem := rpm - len(kept)
	if rem < 0 {
		rem = 0
	}
	reset := int(time.Until(kept[0].Add(time.Minute)).Seconds()) + 1
	if reset < 1 {
		reset = 1
	}
	return true, rem, reset
}

func writeRateLimitHeaders(w http.ResponseWriter, limit, remaining, resetSec int, throttled bool) {
	if limit <= 0 {
		return
	}
	w.Header().Set("X-RateLimit-Limit-Requests", fmt.Sprintf("%d", limit))
	w.Header().Set("X-RateLimit-Remaining-Requests", fmt.Sprintf("%d", remaining))
	w.Header().Set("X-RateLimit-Reset-Requests", fmt.Sprintf("%ds", resetSec))
	if throttled && resetSec > 0 {
		w.Header().Set("Retry-After", fmt.Sprintf("%d", resetSec))
	}
}

// GenerateEnterpriseAPIKey creates a high-entropy scoped key ("cd_sk_" + 48 hex chars),
// returning (plaintextOnce, displayPrefix, sha256HexHash).
func GenerateEnterpriseAPIKey() (string, string, string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", "", "", err
	}
	raw := "cd_sk_" + hex.EncodeToString(buf)
	prefix := raw[:14] + "..." + raw[len(raw)-4:]
	return raw, prefix, HashAPIKey(raw), nil
}

// HashAPIKey computes lowercase hex SHA-256 of an API key so plaintext keys are never persisted.
func HashAPIKey(rawKey string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawKey)))
	return hex.EncodeToString(sum[:])
}

type openAIChatMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

func extractOpenAIContentText(content any) string {
	switch v := content.(type) {
	case string:
		return strings.TrimSpace(v)
	case []any:
		var parts []string
		for _, item := range v {
			if m, ok := item.(map[string]any); ok {
				if t, _ := m["type"].(string); t == "text" || t == "" {
					if txt, ok := m["text"].(string); ok && strings.TrimSpace(txt) != "" {
						parts = append(parts, strings.TrimSpace(txt))
					}
				}
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

// ExtractOpenAIPrompt converts an OpenAI messages[] array into an effective prompt for CorpDock's AgentEngine.
func ExtractOpenAIPrompt(messages []openAIChatMessage) string {
	if len(messages) == 0 {
		return ""
	}
	var sysParts []string
	var turns []struct{ role, text string }
	for _, m := range messages {
		txt := extractOpenAIContentText(m.Content)
		if txt == "" {
			continue
		}
		role := strings.ToLower(strings.TrimSpace(m.Role))
		if role == "system" || role == "developer" {
			sysParts = append(sysParts, txt)
		} else {
			turns = append(turns, struct{ role, text string }{role: role, text: txt})
		}
	}
	if len(turns) == 0 {
		return strings.Join(sysParts, "\n")
	}
	// Single user message without extra history -> pass directly
	if len(turns) == 1 && len(sysParts) == 0 {
		return turns[0].text
	}
	var sb strings.Builder
	if len(sysParts) > 0 {
		sb.WriteString("[调用方附加要求]\n")
		sb.WriteString(strings.Join(sysParts, "\n"))
		sb.WriteString("\n\n")
	}
	if len(turns) > 1 {
		sb.WriteString("[历史对话上下文]\n")
		for _, t := range turns[:len(turns)-1] {
			label := "用户"
			if t.role == "assistant" {
				label = "助手"
			}
			sb.WriteString(fmt.Sprintf("%s: %s\n", label, t.text))
		}
		sb.WriteString("\n[当前最新问题]\n")
	}
	sb.WriteString(turns[len(turns)-1].text)
	return strings.TrimSpace(sb.String())
}

type authenticatedAPIKey struct {
	ID           string
	Name         string
	KeyPrefix    string
	UserID       string
	AgentID      string
	RateLimitRPM int
	RemainingRPM int
	ResetSec     int
	Principal    RequestPrincipal
}

func writeOpenAIError(w http.ResponseWriter, status int, msg, errType, code string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]any{
			"message": msg,
			"type":    errType,
			"param":   nil,
			"code":    code,
		},
	})
}

func (s *Server) authenticateAPIKey(w http.ResponseWriter, r *http.Request) (*authenticatedAPIKey, int, string, string, string) {
	raw := ""
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		raw = strings.TrimSpace(auth[7:])
	}
	if raw == "" {
		raw = strings.TrimSpace(r.Header.Get("X-API-Key"))
	}
	if raw == "" || !strings.HasPrefix(raw, "cd_sk_") {
		return nil, http.StatusUnauthorized, "Missing or malformed CorpDock API Key (expected Authorization: Bearer cd_sk_...)", "authentication_error", "invalid_api_key"
	}
	if s.store == nil {
		return nil, http.StatusServiceUnavailable, "Database unavailable", "server_error", "server_error"
	}
	h := HashAPIKey(raw)
	var rec authenticatedAPIKey
	var revoked bool
	var expiresAt *time.Time
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT id, name, key_prefix, user_id, COALESCE(agent_id,''), rate_limit_rpm, revoked, expires_at
		FROM api_keys WHERE key_hash=$1 LIMIT 1
	`, h).Scan(&rec.ID, &rec.Name, &rec.KeyPrefix, &rec.UserID, &rec.AgentID, &rec.RateLimitRPM, &revoked, &expiresAt)
	if err != nil {
		return nil, http.StatusUnauthorized, "Invalid API Key", "authentication_error", "invalid_api_key"
	}
	if revoked {
		return nil, http.StatusUnauthorized, "This API Key has been revoked", "authentication_error", "api_key_revoked"
	}
	if expiresAt != nil && expiresAt.Before(time.Now()) {
		return nil, http.StatusUnauthorized, "This API Key has expired", "authentication_error", "api_key_expired"
	}
	p, ok := s.loadPrincipalFromDB(r.Context(), rec.UserID, "api_key:"+rec.ID)
	if !ok {
		return nil, http.StatusUnauthorized, "Bound enterprise user no longer exists", "authentication_error", "user_not_found"
	}
	if p.Status == "disabled" {
		return nil, http.StatusForbidden, "Bound enterprise user has been offboarded / disabled", "permission_error", "user_disabled"
	}
	allowed, rem, resetSec := s.apiKeyLimiter.AllowWithInfo(rec.ID, rec.RateLimitRPM)
	writeRateLimitHeaders(w, rec.RateLimitRPM, rem, resetSec, !allowed)
	if !allowed {
		return nil, http.StatusTooManyRequests, fmt.Sprintf("API Key rate limit exceeded (%d req/min, retry after %ds)", rec.RateLimitRPM, resetSec), "rate_limit_error", "rate_limit_exceeded"
	}
	rec.RemainingRPM = rem
	rec.ResetSec = resetSec
	rec.Principal = p
	go func(kid string) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = s.store.Pool.Exec(ctx, `UPDATE api_keys SET usage_count = usage_count + 1, last_used_at = NOW() WHERE id=$1`, kid)
	}(rec.ID)
	return &rec, http.StatusOK, "", "", ""
}

func readMetaInt(meta map[string]any, key string) int {
	if meta == nil {
		return 0
	}
	if v, ok := meta[key].(int); ok {
		return v
	}
	if v, ok := meta[key].(float64); ok {
		return int(v)
	}
	return 0
}

type openAINonStreamOutcome struct {
	FinalContent      string
	ErrText           string
	PendingApprovalID string
	PromptToks        int
	CompToks          int
	CachedToks        int
	ToolsUsed         []string
	CitationsCount    int
}

func collectOpenAINonStreamOutcome(evCh <-chan core.AgentEvent) openAINonStreamOutcome {
	out := openAINonStreamOutcome{ToolsUsed: make([]string, 0)}
	seenTools := map[string]bool{}
	for ev := range evCh {
		switch ev.Type {
		case core.EventToolCall:
			if ev.Content != "" && !seenTools[ev.Content] {
				seenTools[ev.Content] = true
				out.ToolsUsed = append(out.ToolsUsed, ev.Content)
			}
		case core.EventApprovalRequired:
			aid, _ := ev.Metadata["approval_id"].(string)
			out.PendingApprovalID = aid
			if out.FinalContent == "" {
				out.FinalContent = fmt.Sprintf("操作已触发企业人工确认门控（审批单 `%s`）：%s。请在 CorpDock 企坞控制台或审批卡片放行后重试。", aid, ev.Content)
			}
		case core.EventMessage:
			out.FinalContent = ev.Content
			if cits, ok := ev.Metadata["citations"].([]map[string]any); ok {
				out.CitationsCount = len(cits)
			} else if citsAny, ok := ev.Metadata["citations"].([]any); ok {
				out.CitationsCount = len(citsAny)
			}
		case core.EventDone:
			out.PromptToks = readMetaInt(ev.Metadata, "prompt_tokens")
			out.CompToks = readMetaInt(ev.Metadata, "completion_tokens")
			out.CachedToks = readMetaInt(ev.Metadata, "cached_tokens")
		case core.EventError:
			out.ErrText = ev.Content
		}
	}
	return out
}

func streamOpenAICompletionEvents(
	evCh <-chan core.AgentEvent,
	completionID string,
	createdUnix int64,
	modelLabel string,
	includeUsage bool,
	sendChunk func(map[string]any),
) {
	// Initial role announcement chunk per OpenAI SSE spec
	sendChunk(map[string]any{
		"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
		"choices": []map[string]any{{"index": 0, "delta": map[string]any{"role": "assistant", "content": ""}, "finish_reason": nil}},
	})

	streamedAny := false
	var finalContent string
	var promptToks, compToks, cachedToks int
	for ev := range evCh {
		switch ev.Type {
		case core.EventMessageDelta:
			if ev.Content != "" {
				streamedAny = true
				sendChunk(map[string]any{
					"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
					"choices": []map[string]any{{"index": 0, "delta": map[string]any{"content": ev.Content}, "finish_reason": nil}},
				})
			}
		case core.EventApprovalRequired:
			aid, _ := ev.Metadata["approval_id"].(string)
			msg := fmt.Sprintf("操作已触发企业人工确认门控（审批单 `%s`）：%s。请在 CorpDock 企坞控制台或审批卡片放行后重试。", aid, ev.Content)
			if !streamedAny {
				streamedAny = true
				sendChunk(map[string]any{
					"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
					"choices": []map[string]any{{"index": 0, "delta": map[string]any{"content": msg}, "finish_reason": nil}},
				})
			}
		case core.EventMessage:
			finalContent = ev.Content
		case core.EventDone:
			promptToks = readMetaInt(ev.Metadata, "prompt_tokens")
			compToks = readMetaInt(ev.Metadata, "completion_tokens")
			cachedToks = readMetaInt(ev.Metadata, "cached_tokens")
		case core.EventError:
			if !streamedAny && ev.Content != "" {
				streamedAny = true
				sendChunk(map[string]any{
					"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
					"choices": []map[string]any{{"index": 0, "delta": map[string]any{"content": "执行错误: " + ev.Content}, "finish_reason": nil}},
				})
			}
		}
	}
	if !streamedAny && finalContent != "" {
		sendChunk(map[string]any{
			"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
			"choices": []map[string]any{{"index": 0, "delta": map[string]any{"content": finalContent}, "finish_reason": nil}},
		})
	}
	sendChunk(map[string]any{
		"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
		"choices": []map[string]any{{"index": 0, "delta": map[string]any{}, "finish_reason": "stop"}},
	})
	if includeUsage {
		sendChunk(map[string]any{
			"id": completionID, "object": "chat.completion.chunk", "created": createdUnix, "model": modelLabel,
			"choices": []map[string]any{},
			"usage": map[string]any{
				"prompt_tokens":         promptToks,
				"completion_tokens":     compToks,
				"total_tokens":          promptToks + compToks,
				"prompt_tokens_details": map[string]any{"cached_tokens": cachedToks},
			},
		})
	}
}

func evaluateAPIKeyExpiry(expires *time.Time, revoked bool, now time.Time) (*int, bool, bool) {
	if expires == nil {
		return nil, false, false
	}
	d := int(expires.Sub(now).Hours() / 24)
	if revoked {
		return &d, false, false
	}
	if expires.Before(now) {
		return &d, false, true
	}
	if d <= 14 {
		return &d, true, false
	}
	return &d, false, false
}

// ==================== ADMIN API KEY MANAGEMENT (/api/v1/api-keys) ====================

func (s *Server) handleListAPIKeys(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT k.id, k.name, k.key_prefix, k.user_id, COALESCE(u.display_name, k.user_id),
		       COALESCE(d.name,'总公司（全员）'), COALESCE(u.status,'active'),
		       COALESCE(k.agent_id,''), COALESCE(a.name,''), k.rate_limit_rpm,
		       k.usage_count, k.last_used_at, k.expires_at, k.revoked, k.created_at
		FROM api_keys k
		LEFT JOIN users u ON u.id = k.user_id
		LEFT JOIN departments d ON d.id = u.department_id
		LEFT JOIN agents a ON a.id = k.agent_id
		ORDER BY k.created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	now := time.Now()
	expiringSoonCount := 0
	for rows.Next() {
		var id, name, prefix, uid, uname, dname, ustat, aid, aname string
		var rpm int
		var usage int64
		var lastUsed, expires *time.Time
		var revoked bool
		var created time.Time
		if rows.Scan(&id, &name, &prefix, &uid, &uname, &dname, &ustat, &aid, &aname, &rpm, &usage, &lastUsed, &expires, &revoked, &created) == nil {
			daysUntil, expiringSoon, isExpired := evaluateAPIKeyExpiry(expires, revoked, now)
			if expiringSoon {
				expiringSoonCount++
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "key_prefix": prefix,
				"user_id": uid, "user_display_name": uname, "department_name": dname, "user_status": ustat,
				"agent_id": aid, "agent_name": aname, "rate_limit_rpm": rpm,
				"usage_count": usage, "last_used_at": lastUsed, "expires_at": expires,
				"days_until_expiry": daysUntil, "expiring_soon": expiringSoon, "expired": isExpired,
				"revoked": revoked, "created_at": created,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "expiring_soon_count": expiringSoonCount})
}

func (s *Server) handleCreateAPIKey(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name         string `json:"name"`
		UserID       string `json:"user_id"`
		AgentID      string `json:"agent_id"`
		RateLimitRPM int    `json:"rate_limit_rpm"`
		ExpiresDays  int    `json:"expires_days"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "密钥名称必填"})
		return
	}
	p := PrincipalFromContext(r.Context())
	uid := strings.TrimSpace(body.UserID)
	if uid == "" {
		uid = p.UserID
	}
	if body.RateLimitRPM <= 0 || body.RateLimitRPM > 600 {
		body.RateLimitRPM = 60
	}
	var userExists bool
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)`, uid).Scan(&userExists); err != nil || !userExists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "绑定的企业员工不存在: " + uid})
		return
	}
	targetAgentID := strings.TrimSpace(body.AgentID)
	if targetAgentID != "" {
		var agentExists bool
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM agents WHERE id=$1)`, targetAgentID).Scan(&agentExists); err != nil || !agentExists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "绑定的目标智能体不存在: " + targetAgentID})
			return
		}
	}
	rawKey, prefix, keyHash, err := GenerateEnterpriseAPIKey()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "generate key failed: " + err.Error()})
		return
	}
	var expiresAt *time.Time
	if body.ExpiresDays > 0 {
		t := time.Now().Add(time.Duration(body.ExpiresDays) * 24 * time.Hour)
		expiresAt = &t
	}
	id := "key-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO api_keys (id, name, key_prefix, key_hash, user_id, agent_id, rate_limit_rpm, expires_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
	`, id, strings.TrimSpace(body.Name), prefix, keyHash, uid, strings.TrimSpace(body.AgentID), body.RateLimitRPM, expiresAt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_api_key", "api_key", id, map[string]any{
		"name": body.Name, "user_id": uid, "agent_id": body.AgentID, "rate_limit_rpm": body.RateLimitRPM, "key_prefix": prefix,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":             id,
		"name":           strings.TrimSpace(body.Name),
		"api_key":        rawKey, // Shown ONCE only!
		"key_prefix":     prefix,
		"user_id":        uid,
		"agent_id":       strings.TrimSpace(body.AgentID),
		"rate_limit_rpm": body.RateLimitRPM,
		"expires_at":     expiresAt,
	})
}

func (s *Server) handleRevokeAPIKey(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE api_keys SET revoked=TRUE WHERE id=$1`, id)
	s.audit(r.Context(), r, "revoke_api_key", "api_key", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "revoked": true})
}

func (s *Server) handleDeleteAPIKey(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM api_keys WHERE id=$1`, id)
	s.audit(r.Context(), r, "delete_api_key", "api_key", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// ==================== OPENAI-COMPATIBLE GATEWAY (/v1/models & /v1/chat/completions) ====================

func (s *Server) handleOpenAIListModels(w http.ResponseWriter, r *http.Request) {
	authKey, status, msg, errType, code := s.authenticateAPIKey(w, r)
	if authKey == nil {
		writeOpenAIError(w, status, msg, errType, code)
		return
	}
	now := time.Now().Unix()
	data := []map[string]any{
		{
			"id":       "corpdock-default",
			"object":   "model",
			"created":  now,
			"owned_by": "corpdock-enterprise",
			"corpdock": map[string]any{"type": "general_agent", "user": authKey.Principal.DisplayName, "department": authKey.Principal.DepartmentName},
		},
	}
	if s.store != nil {
		agentQ := `SELECT id, name, slug FROM agents WHERE enabled=TRUE`
		var agentArgs []any
		if authKey.AgentID != "" {
			agentQ += ` AND id=$1`
			agentArgs = append(agentArgs, authKey.AgentID)
		} else if !authKey.Principal.IsSuperAdmin() {
			agentQ += ` AND (cardinality(allowed_dept_ids)=0 OR allowed_dept_ids && $1::text[])`
			agentArgs = append(agentArgs, authKey.Principal.DeptChain)
		}
		agentQ += ` ORDER BY updated_at DESC`
		if rows, err := s.store.Pool.Query(r.Context(), agentQ, agentArgs...); err == nil {
			for rows.Next() {
				var id, name, slug string
				if rows.Scan(&id, &name, &slug) == nil {
					data = append(data, map[string]any{
						"id":       "agent:" + id,
						"object":   "model",
						"created":  now,
						"owned_by": "corpdock-agent",
						"corpdock": map[string]any{"agent_id": id, "name": name, "slug": slug},
					})
				}
			}
			rows.Close()
		}
		if rows, err := s.store.Pool.Query(r.Context(), `SELECT model_id, name FROM model_providers WHERE enabled=TRUE AND COALESCE(model_type,'chat')='chat' ORDER BY is_default DESC, sort_order ASC`); err == nil {
			seen := map[string]bool{}
			for rows.Next() {
				var mid, name string
				if rows.Scan(&mid, &name) == nil && mid != "" && !seen[mid] {
					seen[mid] = true
					data = append(data, map[string]any{
						"id":       mid,
						"object":   "model",
						"created":  now,
						"owned_by": "corpdock-model-proxy",
						"corpdock": map[string]any{"display_name": name},
					})
				}
			}
			rows.Close()
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"object": "list", "data": data})
}

func (s *Server) resolveGatewayRoute(ctx context.Context, requestedModel, keyPinnedAgentID string) (agentID, modelOverride, effectiveModelLabel string) {
	req := strings.TrimSpace(requestedModel)
	if keyPinnedAgentID != "" {
		return keyPinnedAgentID, "", "agent:" + keyPinnedAgentID
	}
	if req == "" || req == "corpdock-default" || req == "corpdock" {
		return "", "", "corpdock-default"
	}
	if strings.HasPrefix(req, "agent:") {
		aid := strings.TrimSpace(strings.TrimPrefix(req, "agent:"))
		return aid, "", req
	}
	if s.store != nil {
		// Check if requested model matches an Agent id or slug
		var aid string
		if s.store.Pool.QueryRow(ctx, `SELECT id FROM agents WHERE id=$1 OR slug=$1 LIMIT 1`, req).Scan(&aid) == nil && aid != "" {
			return aid, "", "agent:" + aid
		}
		// Check if requested model matches an enabled chat model_provider id or model_id
		var mpID string
		if s.store.Pool.QueryRow(ctx, `SELECT id FROM model_providers WHERE enabled=TRUE AND (id=$1 OR model_id=$1) LIMIT 1`, req).Scan(&mpID) == nil && mpID != "" {
			return "", mpID, req
		}
	}
	return "", "", req
}

func (s *Server) handleOpenAIChatCompletions(w http.ResponseWriter, r *http.Request) {
	authKey, status, msg, errType, code := s.authenticateAPIKey(w, r)
	if authKey == nil {
		writeOpenAIError(w, status, msg, errType, code)
		return
	}
	var body struct {
		Model         string              `json:"model"`
		Messages      []openAIChatMessage `json:"messages"`
		Stream        bool                `json:"stream"`
		User          string              `json:"user"`
		StreamOptions *struct {
			IncludeUsage bool `json:"include_usage"`
		} `json:"stream_options"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeOpenAIError(w, http.StatusBadRequest, "Invalid JSON request body: "+err.Error(), "invalid_request_error", "invalid_json")
		return
	}
	prompt := ExtractOpenAIPrompt(body.Messages)
	if prompt == "" {
		writeOpenAIError(w, http.StatusBadRequest, "messages must contain at least one non-empty text message", "invalid_request_error", "missing_messages")
		return
	}
	if s.registry == nil || s.registry.Agent == nil {
		writeOpenAIError(w, http.StatusServiceUnavailable, "AgentEngine unavailable", "server_error", "agent_unavailable")
		return
	}

	agentID, modelOverride, modelLabel := s.resolveGatewayRoute(r.Context(), body.Model, authKey.AgentID)
	if agentID != "" && s.store != nil && !authKey.Principal.IsSuperAdmin() {
		var allowed bool
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT EXISTS(
				SELECT 1 FROM agents
				WHERE id=$1 AND enabled=TRUE AND (cardinality(allowed_dept_ids)=0 OR allowed_dept_ids && $2::text[])
			)
		`, agentID, authKey.Principal.DeptChain).Scan(&allowed)
		if !allowed {
			writeOpenAIError(w, http.StatusForbidden, "Bound enterprise user does not have department access to target agent "+agentID, "permission_error", "agent_access_denied")
			return
		}
	}
	sessionID := strings.TrimSpace(r.Header.Get("X-CorpDock-Session-ID"))
	if sessionID != "" {
		authCtx := context.WithValue(r.Context(), principalCtxKey{}, authKey.Principal)
		if !s.canAccessSession(authCtx, sessionID) {
			s.audit(authCtx, r, "rbac_denied", "session", sessionID, map[string]any{
				"via": "openai_gateway", "api_key_id": authKey.ID, "user_id": authKey.UserID,
			})
			writeOpenAIError(w, http.StatusForbidden, "Bound enterprise user does not own target session "+sessionID, "permission_error", "session_access_denied")
			return
		}
	} else {
		sessionID = "sess-api-" + uuid.NewString()[:8]
	}
	completionID := "chatcmpl-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:24]
	createdUnix := time.Now().Unix()

	runCtx, cancel := context.WithTimeout(r.Context(), 180*time.Second)
	defer cancel()

	evCh, err := s.registry.Agent.Run(runCtx, core.RunRequest{
		SessionID:       sessionID,
		AgentID:         agentID,
		ModelProviderID: modelOverride,
		UserID:          authKey.UserID,
		DepartmentID:    authKey.Principal.DepartmentID,
		Channel:         "openai_api",
		Prompt:          prompt,
	})
	if err != nil {
		writeOpenAIError(w, http.StatusInternalServerError, err.Error(), "server_error", "agent_run_failed")
		return
	}

	// Audit invocation asynchronously under the bound enterprise user with a cloned request & bounded timeout
	auditReq := r.Clone(context.WithValue(context.Background(), principalCtxKey{}, authKey.Principal))
	go func(reqCopy *http.Request, keyID, keyPrefix, mLabel string, isStream bool, sid string) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[openai-gateway] panic recovered in async audit: %v", rec)
			}
		}()
		auditCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		s.audit(auditCtx, reqCopy,
			"openai_gateway_chat", "api_key", keyID, map[string]any{
				"key_prefix": keyPrefix, "model": mLabel, "stream": isStream, "session_id": sid,
			})
	}(auditReq, authKey.ID, authKey.KeyPrefix, modelLabel, body.Stream, sessionID)

	if body.Stream {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		w.Header().Set("X-Accel-Buffering", "no")
		flusher, _ := w.(http.Flusher)

		sendChunk := func(payload map[string]any) {
			b, _ := json.Marshal(payload)
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			if flusher != nil {
				flusher.Flush()
			}
		}

		includeUsage := body.StreamOptions != nil && body.StreamOptions.IncludeUsage
		streamOpenAICompletionEvents(evCh, completionID, createdUnix, modelLabel, includeUsage, sendChunk)
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		if flusher != nil {
			flusher.Flush()
		}
		return
	}

	// Non-streaming OpenAI JSON response
	out := collectOpenAINonStreamOutcome(evCh)
	if out.FinalContent == "" && out.ErrText != "" {
		writeOpenAIError(w, http.StatusBadGateway, out.ErrText, "server_error", "agent_error")
		return
	}
	cdMeta := map[string]any{
		"session_id":      sessionID,
		"user_id":         authKey.UserID,
		"department":      authKey.Principal.DepartmentName,
		"tools_used":      out.ToolsUsed,
		"citations_count": out.CitationsCount,
	}
	if out.PendingApprovalID != "" {
		cdMeta["pending_approval_id"] = out.PendingApprovalID
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":      completionID,
		"object":  "chat.completion",
		"created": createdUnix,
		"model":   modelLabel,
		"choices": []map[string]any{
			{
				"index":         0,
				"message":       map[string]any{"role": "assistant", "content": out.FinalContent},
				"finish_reason": "stop",
			},
		},
		"usage": map[string]any{
			"prompt_tokens":         out.PromptToks,
			"completion_tokens":     out.CompToks,
			"total_tokens":          out.PromptToks + out.CompToks,
			"prompt_tokens_details": map[string]any{"cached_tokens": out.CachedToks},
		},
		"corpdock_meta": cdMeta,
	})
}
