package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
)

// loginRateLimiter guards POST /api/v1/auth/login against brute-force guessing (15 attempts / 5 min per IP).
type loginRateLimiter struct {
	mu      sync.Mutex
	buckets map[string][]time.Time
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{buckets: make(map[string][]time.Time)}
}

func (l *loginRateLimiter) Allow(clientIP string, maxAttempts int, window time.Duration) bool {
	if l == nil || maxAttempts <= 0 {
		return true
	}
	now := time.Now()
	cutoff := now.Add(-window)
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.buckets) >= 256 {
		for ip, list := range l.buckets {
			active := false
			for _, ts := range list {
				if ts.After(cutoff) {
					active = true
					break
				}
			}
			if !active {
				delete(l.buckets, ip)
			}
		}
		for len(l.buckets) >= 4096 {
			for ip := range l.buckets {
				delete(l.buckets, ip)
				if len(l.buckets) < 3072 {
					break
				}
			}
		}
	}
	prev := l.buckets[clientIP]
	kept := prev[:0]
	for _, ts := range prev {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= maxAttempts {
		l.buckets[clientIP] = kept
		return false
	}
	kept = append(kept, now)
	l.buckets[clientIP] = kept
	return true
}

func extractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

type principalCtxKey struct{}

// RequestPrincipal represents the authenticated/active enterprise employee for the current HTTP request.
type RequestPrincipal struct {
	UserID           string   `json:"user_id"`
	Username         string   `json:"username"`
	DisplayName      string   `json:"display_name"`
	Email            string   `json:"email"`
	Role             string   `json:"role"` // super_admin | dept_admin | member
	DepartmentID     string   `json:"department_id"`
	DepartmentName   string   `json:"department_name"`
	DeptChain        []string `json:"dept_chain"`
	Status           string   `json:"status"` // active | disabled
	MonthlyBudgetUSD float64  `json:"monthly_budget_usd"`
	UsedBudgetUSD    float64  `json:"used_budget_usd"`
	HasPassword      bool     `json:"has_password"`
	AuthSource       string   `json:"auth_source"` // jwt | header | default
}

func (p RequestPrincipal) IsSuperAdmin() bool {
	return p.Role == "super_admin"
}

func (p RequestPrincipal) IsDeptOrSuperAdmin() bool {
	return p.Role == "super_admin" || p.Role == "dept_admin"
}

// PrincipalFromContext retrieves the resolved RequestPrincipal from ctx, defaulting safely to super_admin in unit tests.
func PrincipalFromContext(ctx context.Context) RequestPrincipal {
	if p, ok := ctx.Value(principalCtxKey{}).(RequestPrincipal); ok && p.UserID != "" {
		return p
	}
	return RequestPrincipal{
		UserID:         "user-admin",
		Username:       "leo",
		DisplayName:    "Leo (企业超管)",
		Role:           "super_admin",
		DepartmentID:   "dept-root",
		DepartmentName: "总公司（全员）",
		DeptChain:      []string{"dept-root"},
		Status:         "active",
		AuthSource:     "default",
	}
}

type jwtPayload struct {
	Sub  string `json:"sub"`
	Role string `json:"role"`
	Dept string `json:"dept"`
	Iat  int64  `json:"iat"`
	Exp  int64  `json:"exp"`
}

// SignPrincipalToken issues a compact HS256 JWT signed with masterKey (pure Go stdlib, zero extra deps).
func SignPrincipalToken(masterKey string, userID, role, deptID string, ttl time.Duration) (string, error) {
	if strings.TrimSpace(masterKey) == "" {
		return "", errors.New("master key required for token signing")
	}
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	now := time.Now().Unix()
	payloadBytes, err := json.Marshal(jwtPayload{
		Sub:  userID,
		Role: role,
		Dept: deptID,
		Iat:  now,
		Exp:  now + int64(ttl.Seconds()),
	})
	if err != nil {
		return "", err
	}
	body := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := header + "." + body
	mac := hmac.New(sha256.New, []byte("corpdock-jwt:"+masterKey))
	_, _ = mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig, nil
}

// VerifyPrincipalToken validates an HS256 JWT signature and expiry and returns its payload.
func VerifyPrincipalToken(masterKey, token string) (*jwtPayload, error) {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed bearer token")
	}
	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte("corpdock-jwt:"+masterKey))
	_, _ = mac.Write([]byte(signingInput))
	expected := mac.Sum(nil)
	got, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(expected, got) {
		return nil, errors.New("invalid token signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, errors.New("invalid token payload")
	}
	var p jwtPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, errors.New("invalid token claims")
	}
	if p.Sub == "" || p.Exp < time.Now().Unix() {
		return nil, errors.New("token expired")
	}
	return &p, nil
}

func isPublicAuthExemptPath(path string) bool {
	if path == "/api/v1/health" || path == "/api/v1/auth/login" || path == "/api/v1/auth/logout" {
		return true
	}
	if strings.HasPrefix(path, "/api/v1/embed/") || strings.HasPrefix(path, "/api/v1/public/shares/") {
		return true
	}
	if strings.HasPrefix(path, "/api/v1/channels/") && strings.HasSuffix(path, "/webhook") {
		return true
	}
	// OpenAI-compatible gateway uses dedicated scoped Bearer cd_sk_... key auth
	if strings.HasPrefix(path, "/v1/") {
		return true
	}
	return false
}

// isPublicInlineStorageKey restricts unauthenticated /api/v1/storage/download strictly to
// inline image prefixes (kb-images/ and chat-images/) so private artifacts, code repos, and
// raw KB documents can never be fetched without super_admin authentication.
func isPublicInlineStorageKey(rawKey string) bool {
	k := strings.TrimSpace(rawKey)
	if k == "" || strings.Contains(k, "..") || strings.Contains(k, "\\") || strings.ContainsAny(k, "\r\n\x00") {
		return false
	}
	cleaned := strings.TrimPrefix(path.Clean("/"+k), "/")
	return strings.HasPrefix(cleaned, "kb-images/") || strings.HasPrefix(cleaned, "chat-images/")
}

func isPublicStorageDownloadRequest(r *http.Request) bool {
	if r == nil || r.Method != http.MethodGet || r.URL.Path != "/api/v1/storage/download" {
		return false
	}
	return r.URL.Query().Get("inline") == "1" && isPublicInlineStorageKey(r.URL.Query().Get("key"))
}

func (s *Server) loadPrincipalFromDB(ctx context.Context, userID, authSource string) (RequestPrincipal, bool) {
	p := RequestPrincipal{
		UserID:         userID,
		DisplayName:    userID,
		Role:           "member",
		DepartmentID:   "dept-root",
		DepartmentName: "总公司（全员）",
		DeptChain:      []string{"dept-root"},
		Status:         "active",
		AuthSource:     authSource,
	}
	if s.store == nil {
		if userID == "user-admin" {
			p.Username = "leo"
			p.DisplayName = "Leo (企业超管)"
			p.Role = "super_admin"
		}
		return p, true
	}
	var pwHash string
	err := s.store.Pool.QueryRow(ctx, `
		SELECT u.id, u.username, u.display_name, COALESCE(u.email,''), u.role,
		       COALESCE(u.department_id,'dept-root'), COALESCE(d.name,'总公司（全员）'),
		       u.status, u.monthly_budget_usd, u.used_budget_usd, COALESCE(u.password_hash,'')
		FROM users u
		LEFT JOIN departments d ON d.id = u.department_id
		WHERE u.id = $1
	`, userID).Scan(
		&p.UserID, &p.Username, &p.DisplayName, &p.Email, &p.Role,
		&p.DepartmentID, &p.DepartmentName, &p.Status, &p.MonthlyBudgetUSD, &p.UsedBudgetUSD, &pwHash,
	)
	if err != nil {
		return RequestPrincipal{}, false
	}
	p.HasPassword = strings.TrimSpace(pwHash) != ""
	// Resolve department ancestry chain up to dept-root (max 6 hops)
	chain := []string{p.DepartmentID}
	seen := map[string]bool{p.DepartmentID: true}
	cur := p.DepartmentID
	for i := 0; i < 6 && cur != "" && cur != "dept-root"; i++ {
		var parentID string
		if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(parent_id,'') FROM departments WHERE id=$1`, cur).Scan(&parentID); err != nil || parentID == "" || seen[parentID] {
			break
		}
		chain = append(chain, parentID)
		seen[parentID] = true
		cur = parentID
	}
	if !seen["dept-root"] {
		chain = append(chain, "dept-root")
	}
	p.DeptChain = chain
	return p, true
}

func (s *Server) withAuthPrincipal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions || isPublicAuthExemptPath(r.URL.Path) || isPublicStorageDownloadRequest(r) {
			next.ServeHTTP(w, r)
			return
		}
		strict := strings.EqualFold(strings.TrimSpace(s.cfg.AuthMode), "required")

		var targetUserID string
		var authSource string

		// 1. Check Bearer JWT first
		if authz := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(authz), "bearer ") {
			token := strings.TrimSpace(authz[7:])
			claims, err := VerifyPrincipalToken(s.cfg.MasterKey, token)
			if err != nil {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"error": "登录令牌无效或已过期，请重新登录",
					"code":  "invalid_token",
				})
				return
			}
			targetUserID = claims.Sub
			authSource = "jwt"
		}

		// 2. Optional self-hosted/workspace persona header when auth_mode != required
		if targetUserID == "" && !strict {
			if hdrUID := strings.TrimSpace(r.Header.Get("X-CorpDock-User-ID")); hdrUID != "" {
				targetUserID = hdrUID
				authSource = "header"
			} else if qUID := strings.TrimSpace(r.URL.Query().Get("as_user_id")); qUID != "" {
				targetUserID = qUID
				authSource = "header"
			}
		}

		// 3. Fallback default admin in optional mode; reject in required mode
		if targetUserID == "" {
			if strict {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"error": "当前实例已启用强制认证模式 (CORPDOCK_AUTH_MODE=required)，请先登录获取 Bearer 令牌",
					"code":  "auth_required",
				})
				return
			}
			targetUserID = "user-admin"
			authSource = "default"
		}

		principal, ok := s.loadPrincipalFromDB(r.Context(), targetUserID, authSource)
		if !ok {
			if strict {
				writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "账号不存在", "code": "user_not_found"})
				return
			}
			// Fallback to user-admin if stale header points to a deleted user
			principal, ok = s.loadPrincipalFromDB(r.Context(), "user-admin", "default")
			if !ok {
				principal = PrincipalFromContext(r.Context())
			}
		}

		// REAL Enterprise Instant Offboarding Enforcement: disabled users are blocked immediately across ALL business APIs!
		if principal.Status == "disabled" && r.URL.Path != "/api/v1/auth/me" {
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":   "该账号已离职停权，所有 AI 对话、知识库检索与企业资产访问权限已立即吊销",
				"code":    "user_disabled",
				"user_id": principal.UserID,
			})
			return
		}

		ctx := context.WithValue(r.Context(), principalCtxKey{}, principal)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	authMode := s.cfg.AuthMode
	if authMode == "" {
		authMode = "optional"
	}
	resp := map[string]any{
		"auth_mode": authMode,
		"user":      p,
	}
	if !strings.EqualFold(authMode, "required") && s.store != nil {
		rows, err := s.store.Pool.Query(r.Context(), `
			SELECT u.id, u.username, u.display_name, COALESCE(u.email,''), u.role,
			       COALESCE(u.department_id,'dept-root'), COALESCE(d.name,'总公司（全员）'),
			       u.status, u.monthly_budget_usd, u.used_budget_usd
			FROM users u
			LEFT JOIN departments d ON d.id = u.department_id
			ORDER BY CASE u.role WHEN 'super_admin' THEN 0 WHEN 'dept_admin' THEN 1 ELSE 2 END, u.created_at ASC
		`)
		if err == nil {
			defer rows.Close()
			list := make([]map[string]any, 0)
			for rows.Next() {
				var id, un, dn, em, role, did, dname, st string
				var mb, ub float64
				if rows.Scan(&id, &un, &dn, &em, &role, &did, &dname, &st, &mb, &ub) == nil {
					list = append(list, map[string]any{
						"user_id": id, "username": un, "display_name": dn, "email": em,
						"role": role, "department_id": did, "department_name": dname,
						"status": st, "monthly_budget_usd": mb, "used_budget_usd": ub,
					})
				}
			}
			resp["switchable_users"] = list
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	clientIP := extractClientIP(r)
	if !s.loginLimiter.Allow(clientIP, 15, 5*time.Minute) {
		s.audit(r.Context(), r, "auth_login_rate_limited", "auth", clientIP, map[string]any{"ip": clientIP})
		writeJSON(w, http.StatusTooManyRequests, map[string]any{
			"error": "登录尝试过于频繁，请 5 分钟后再试",
			"code":  "rate_limited",
		})
		return
	}
	var body struct {
		Identifier string `json:"identifier"`
		UserID     string `json:"user_id"`
		Username   string `json:"username"`
		Email      string `json:"email"`
		Password   string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	ident := strings.TrimSpace(body.Identifier)
	if ident == "" {
		ident = strings.TrimSpace(body.UserID)
	}
	if ident == "" {
		ident = strings.TrimSpace(body.Username)
	}
	if ident == "" {
		ident = strings.TrimSpace(body.Email)
	}
	if ident == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "identifier, user_id, username, or email is required"})
		return
	}
	uid := ident
	var storedHash string
	if s.store != nil {
		var resolved string
		if err := s.store.Pool.QueryRow(r.Context(), `
			SELECT id, COALESCE(password_hash,'') FROM users
			WHERE id=$1 OR LOWER(username)=LOWER($1) OR LOWER(email)=LOWER($1) LIMIT 1
		`, ident).Scan(&resolved, &storedHash); err == nil && resolved != "" {
			uid = resolved
		}
	}
	p, ok := s.loadPrincipalFromDB(r.Context(), uid, "jwt")
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "未找到匹配的企业账号"})
		return
	}
	if p.Status == "disabled" {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error": "该账号已离职停权，禁止签发登录令牌",
			"code":  "user_disabled",
		})
		return
	}
	// Strictly verify salted PBKDF2-HMAC-SHA256 password whenever a password has been configured on the account
	if strings.TrimSpace(storedHash) != "" {
		if body.Password == "" || !crypto.VerifyPassword(body.Password, storedHash) {
			s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_login_failed", "user", p.UserID, map[string]any{
				"reason": "invalid_password", "ip": clientIP,
			})
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error":             "账号或密码错误，请输入正确的登录密码",
				"code":              "invalid_credentials",
				"password_required": true,
			})
			return
		}
	}
	token, err := SignPrincipalToken(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, 7*24*time.Hour)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_login", "user", p.UserID, map[string]any{
		"role": p.Role, "department_id": p.DepartmentID, "password_verified": strings.TrimSpace(storedHash) != "",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"token":      token,
		"expires_in": 7 * 24 * 3600,
		"user":       p,
	})
}

func (s *Server) handleAuthSetPassword(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	var body struct {
		UserID          string `json:"user_id"`
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
		ClearPassword   bool   `json:"clear_password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	targetUID := strings.TrimSpace(body.UserID)
	if targetUID == "" {
		targetUID = p.UserID
	}
	if targetUID != p.UserID && !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可重置其他员工的登录密码"})
		return
	}
	if body.ClearPassword {
		if !p.IsSuperAdmin() {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可清空密码"})
			return
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET password_hash='', password_updated_at=NOW() WHERE id=$1`, targetUID)
		s.audit(r.Context(), r, "auth_password_cleared", "user", targetUID, nil)
		writeJSON(w, http.StatusOK, map[string]any{"user_id": targetUID, "has_password": false})
		return
	}
	if targetUID == p.UserID && !p.IsSuperAdmin() {
		var curHash string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(password_hash,'') FROM users WHERE id=$1`, targetUID).Scan(&curHash)
		if curHash != "" && !crypto.VerifyPassword(body.CurrentPassword, curHash) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "当前原密码不正确"})
			return
		}
	}
	hashed, err := crypto.HashPassword(body.NewPassword)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	_, err = s.store.Pool.Exec(r.Context(), `UPDATE users SET password_hash=$2, password_updated_at=NOW() WHERE id=$1`, targetUID, hashed)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "auth_password_updated", "user", targetUID, map[string]any{"self_service": targetUID == p.UserID})
	writeJSON(w, http.StatusOK, map[string]any{"user_id": targetUID, "has_password": true})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleSeedDemoTemplates(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可恢复示例智能体与自动化模板"})
		return
	}
	if s.store == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	summary, err := s.store.SeedDemoTemplates(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "seed_demo_templates", "system", "demo_templates", map[string]any{"restored": summary})
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "restored",
		"restored": summary,
		"message":  "已按需恢复企业示例智能体与自动化任务模板（不会覆盖现有配置，重启后仍遵循手动删除记录）",
	})
}
