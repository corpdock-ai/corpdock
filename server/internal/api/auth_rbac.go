package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/google/uuid"
)

var (
	reValidUsername = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$`)
	reValidEmail    = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
)

// accountLockTracker enforces per-account consecutive password failure lockout (5 failures -> 5 min lock).
type accountLockEntry struct {
	failures    int
	lastFailure time.Time
	lockedUntil time.Time
}

type accountLockTracker struct {
	mu      sync.Mutex
	entries map[string]*accountLockEntry
}

func newAccountLockTracker() *accountLockTracker {
	return &accountLockTracker{entries: make(map[string]*accountLockEntry)}
}

func (a *accountLockTracker) Check(key string) (bool, int) {
	if a == nil || key == "" {
		return false, 0
	}
	now := time.Now()
	a.mu.Lock()
	defer a.mu.Unlock()
	ent, ok := a.entries[key]
	if !ok {
		return false, 0
	}
	if ent.lockedUntil.After(now) {
		sec := int(time.Until(ent.lockedUntil).Seconds()) + 1
		if sec < 1 {
			sec = 1
		}
		return true, sec
	}
	if now.Sub(ent.lastFailure) > 15*time.Minute {
		delete(a.entries, key)
	}
	return false, 0
}

func (a *accountLockTracker) RecordFailure(key string, maxFailures int, lockDuration time.Duration) (locked bool, remaining int, retryAfterSec int) {
	if a == nil || key == "" || maxFailures <= 0 {
		return false, maxFailures, 0
	}
	now := time.Now()
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.entries) >= 2048 {
		for k, e := range a.entries {
			if now.Sub(e.lastFailure) > 15*time.Minute && !e.lockedUntil.After(now) {
				delete(a.entries, k)
			}
		}
	}
	ent := a.entries[key]
	if ent == nil || now.Sub(ent.lastFailure) > 15*time.Minute {
		ent = &accountLockEntry{}
		a.entries[key] = ent
	}
	ent.failures++
	ent.lastFailure = now
	if ent.failures >= maxFailures {
		ent.lockedUntil = now.Add(lockDuration)
		ent.failures = 0
		return true, 0, int(lockDuration.Seconds())
	}
	return false, maxFailures - ent.failures, 0
}

func (a *accountLockTracker) Reset(key string) {
	if a == nil || key == "" {
		return
	}
	a.mu.Lock()
	delete(a.entries, key)
	a.mu.Unlock()
}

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

func isTrustedProxyIP(ipStr string) bool {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		return true
	}
	if extra := strings.TrimSpace(os.Getenv("CORPDOCK_TRUSTED_PROXIES")); extra != "" {
		for _, item := range strings.Split(extra, ",") {
			item = strings.TrimSpace(item)
			if item == "" {
				continue
			}
			if strings.Contains(item, "/") {
				if _, cidr, err := net.ParseCIDR(item); err == nil && cidr.Contains(ip) {
					return true
				}
			} else if p := net.ParseIP(item); p != nil && p.Equal(ip) {
				return true
			}
		}
	}
	return false
}

func extractClientIP(r *http.Request) string {
	remoteRaw := strings.TrimSpace(r.RemoteAddr)
	remoteHost := remoteRaw
	if host, _, err := net.SplitHostPort(remoteRaw); err == nil && host != "" {
		remoteHost = host
	}
	// Only trust X-Forwarded-For / X-Real-IP when the immediate peer is a trusted reverse proxy
	// (loopback / private Docker/LAN network / CORPDOCK_TRUSTED_PROXIES). Otherwise ignore spoofable headers.
	if isTrustedProxyIP(remoteHost) {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			// Walk right-to-left and pick the first untrusted client IP so a client cannot spoof the leftmost entry.
			for i := len(parts) - 1; i >= 0; i-- {
				cand := strings.TrimSpace(parts[i])
				if cand == "" {
					continue
				}
				if ip := net.ParseIP(cand); ip != nil && !isTrustedProxyIP(cand) {
					return cand
				}
			}
			// All entries were private/trusted IPs: fall back to the leftmost valid IP.
			for _, part := range parts {
				cand := strings.TrimSpace(part)
				if net.ParseIP(cand) != nil {
					return cand
				}
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if net.ParseIP(xri) != nil {
				return xri
			}
		}
	}
	return remoteHost
}

type principalCtxKey struct{}

// RequestPrincipal represents the authenticated/active enterprise employee for the current HTTP request.
type RequestPrincipal struct {
	UserID             string   `json:"user_id"`
	Username           string   `json:"username"`
	DisplayName        string   `json:"display_name"`
	Email              string   `json:"email"`
	Role               string   `json:"role"` // super_admin | dept_admin | member
	DepartmentID       string   `json:"department_id"`
	DepartmentName     string   `json:"department_name"`
	DeptChain          []string `json:"dept_chain"`
	Status             string   `json:"status"` // active | disabled
	MonthlyBudgetUSD   float64  `json:"monthly_budget_usd"`
	UsedBudgetUSD      float64  `json:"used_budget_usd"`
	HasPassword        bool     `json:"has_password"`
	MustChangePassword bool     `json:"must_change_password"`
	LastLoginAt        string   `json:"last_login_at,omitempty"`
	TokenVersion       int      `json:"token_version"`
	AuthSource         string   `json:"auth_source"` // jwt | header | default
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
		TokenVersion:   1,
		AuthSource:     "default",
	}
}

type jwtPayload struct {
	Sub  string `json:"sub"`
	Role string `json:"role"`
	Dept string `json:"dept"`
	Tv   int    `json:"tv,omitempty"`
	Iat  int64  `json:"iat"`
	Exp  int64  `json:"exp"`
}

// IsTokenVersionValid enforces server-side instant JWT revocation.
// Legacy tokens minted before migration 016 (claimTv == 0) remain valid only while
// the user's token_version is still at its initial value (1); once revoked or password
// rotated (token_version >= 2), only tokens with the exact matching tv are accepted.
func IsTokenVersionValid(claimTv, currentVersion int) bool {
	if currentVersion <= 0 {
		currentVersion = 1
	}
	if claimTv <= 0 {
		return currentVersion == 1
	}
	return claimTv == currentVersion
}

// SignPrincipalToken issues a compact HS256 JWT signed with masterKey (version 1 default).
func SignPrincipalToken(masterKey string, userID, role, deptID string, ttl time.Duration) (string, error) {
	return SignPrincipalTokenWithVersion(masterKey, userID, role, deptID, 1, ttl)
}

// SignPrincipalTokenWithVersion issues an HS256 JWT bound to the user's current token_version
// so admins (or the user themselves) can instantaneously revoke all previously minted tokens.
func SignPrincipalTokenWithVersion(masterKey string, userID, role, deptID string, tokenVersion int, ttl time.Duration) (string, error) {
	return signTokenWithPrefix("corpdock-jwt:", masterKey, userID, role, deptID, tokenVersion, ttl)
}

// VerifyPrincipalToken validates an HS256 JWT signature and expiry and returns its payload.
func VerifyPrincipalToken(masterKey, token string) (*jwtPayload, error) {
	return verifyTokenWithPrefix("corpdock-jwt:", masterKey, token)
}

// SignRefreshTokenWithVersion issues a long-lived refresh token bound to token_version,
// domain-separated from access tokens so access tokens cannot be replayed as refresh tokens.
func SignRefreshTokenWithVersion(masterKey, userID, role, deptID string, tokenVersion int, ttl time.Duration) (string, error) {
	return signTokenWithPrefix("corpdock-refresh:", masterKey, userID, role, deptID, tokenVersion, ttl)
}

// VerifyRefreshToken validates a refresh token signature and expiry.
func VerifyRefreshToken(masterKey, token string) (*jwtPayload, error) {
	return verifyTokenWithPrefix("corpdock-refresh:", masterKey, token)
}

func signTokenWithPrefix(prefix, masterKey, userID, role, deptID string, tokenVersion int, ttl time.Duration) (string, error) {
	if strings.TrimSpace(masterKey) == "" {
		return "", errors.New("master key required for token signing")
	}
	if tokenVersion <= 0 {
		tokenVersion = 1
	}
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	now := time.Now().Unix()
	payloadBytes, err := json.Marshal(jwtPayload{
		Sub:  userID,
		Role: role,
		Dept: deptID,
		Tv:   tokenVersion,
		Iat:  now,
		Exp:  now + int64(ttl.Seconds()),
	})
	if err != nil {
		return "", err
	}
	body := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := header + "." + body
	mac := hmac.New(sha256.New, []byte(prefix+masterKey))
	_, _ = mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig, nil
}

func verifyTokenWithPrefix(prefix, masterKey, token string) (*jwtPayload, error) {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed bearer token")
	}
	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte(prefix+masterKey))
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
	if path == "/api/v1/health" ||
		path == "/api/v1/auth/login" ||
		path == "/api/v1/auth/register" ||
		path == "/api/v1/auth/refresh" ||
		path == "/api/v1/auth/logout" {
		return true
	}
	if strings.HasPrefix(path, "/api/v1/embed/") || strings.HasPrefix(path, "/api/v1/public/shares/") {
		return true
	}
	if strings.HasPrefix(path, "/api/v1/channels/") && strings.HasSuffix(path, "/webhook") {
		return true
	}
	// OpenAI-compatible gateway and built-in MCP Server use dedicated scoped Bearer cd_sk_... or JWT auth
	if strings.HasPrefix(path, "/v1/") || path == "/api/v1/mcp" {
		return true
	}
	return false
}

// isPublicInlineStorageKey restricts unauthenticated /api/v1/storage/download strictly to
// inline image prefixes (kb-images/, chat-images/, generated-images/) so private artifacts,
// code repos, and raw KB documents can never be fetched without super_admin authentication.
func isPublicInlineStorageKey(rawKey string) bool {
	k := strings.TrimSpace(rawKey)
	if k == "" || strings.Contains(k, "..") || strings.Contains(k, "\\") || strings.ContainsAny(k, "\r\n\x00") {
		return false
	}
	cleaned := strings.TrimPrefix(path.Clean("/"+k), "/")
	return strings.HasPrefix(cleaned, "kb-images/") ||
		strings.HasPrefix(cleaned, "chat-images/") ||
		strings.HasPrefix(cleaned, "generated-images/")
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
		TokenVersion:   1,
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
		       u.status, u.monthly_budget_usd, u.used_budget_usd, COALESCE(u.password_hash,''),
		       COALESCE(u.must_change_password, FALSE),
		       COALESCE(to_char(u.last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), ''),
		       COALESCE(u.token_version, 1)
		FROM users u
		LEFT JOIN departments d ON d.id = u.department_id
		WHERE u.id = $1
	`, userID).Scan(
		&p.UserID, &p.Username, &p.DisplayName, &p.Email, &p.Role,
		&p.DepartmentID, &p.DepartmentName, &p.Status, &p.MonthlyBudgetUSD, &p.UsedBudgetUSD, &pwHash,
		&p.MustChangePassword, &p.LastLoginAt, &p.TokenVersion,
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

func (s *Server) loadAllDepartmentIDs(ctx context.Context) []string {
	depts := []string{"dept-root"}
	seen := map[string]bool{"dept-root": true}
	if s.store == nil || s.store.Pool == nil {
		return depts
	}
	rows, err := s.store.Pool.Query(ctx, `SELECT id FROM departments`)
	if err != nil {
		return depts
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil && id != "" && !seen[id] {
			depts = append(depts, id)
			seen[id] = true
		}
	}
	return depts
}

func (s *Server) withAuthPrincipal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions || isPublicAuthExemptPath(r.URL.Path) || isPublicStorageDownloadRequest(r) ||
			(r.Method == http.MethodGet && (r.URL.Path == "/api/v1/workspace/branding" || r.URL.Path == "/api/v1/auth/config")) {
			next.ServeHTTP(w, r)
			return
		}
		strict := strings.EqualFold(strings.TrimSpace(s.cfg.AuthMode), "required")

		var targetUserID string
		var authSource string
		var jwtClaims *jwtPayload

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
			jwtClaims = claims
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

		// Zero-Trust Instant JWT Revocation: reject tokens minted before password rotation or admin force-logout
		if authSource == "jwt" && jwtClaims != nil && !IsTokenVersionValid(jwtClaims.Tv, principal.TokenVersion) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error": "当前登录会话已被吊销或已修改密码，请重新登录",
				"code":  "token_revoked",
			})
			return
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

func (s *Server) isRegistrationAllowed(ctx context.Context) bool {
	allowed := s.cfg.AllowRegistration
	if s.store == nil || s.store.Pool == nil {
		return allowed
	}
	var raw []byte
	if err := s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='auth_settings'`).Scan(&raw); err == nil && len(raw) > 0 {
		var cfg struct {
			AllowRegistration *bool `json:"allow_registration"`
		}
		if json.Unmarshal(raw, &cfg) == nil && cfg.AllowRegistration != nil {
			return *cfg.AllowRegistration
		}
	}
	return allowed
}

func (s *Server) handleAuthConfigGet(w http.ResponseWriter, r *http.Request) {
	authMode := strings.TrimSpace(s.cfg.AuthMode)
	if authMode == "" {
		authMode = "required"
	}
	hasUsers := true
	if s.store != nil && s.store.Pool != nil {
		var cnt int
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users`).Scan(&cnt); err == nil {
			hasUsers = cnt > 0
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_mode":          authMode,
		"allow_registration": s.isRegistrationAllowed(r.Context()),
		"has_users":          hasUsers,
		"password_policy": map[string]any{
			"min_length":     8,
			"max_length":     32,
			"require_letter": true,
			"require_number": true,
			"description":    "密码需为 8-32 位字符，且同时包含字母和数字",
		},
	})
}

func (s *Server) handleAuthConfigPut(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可修改认证与注册策略"})
		return
	}
	var body struct {
		AllowRegistration bool `json:"allow_registration"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if s.store != nil && s.store.Pool != nil {
		payload, _ := json.Marshal(map[string]any{"allow_registration": body.AllowRegistration})
		if _, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at)
			VALUES ('auth_settings', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
		`, string(payload)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}
	s.audit(r.Context(), r, "auth_config_updated", "system", "auth_settings", map[string]any{
		"allow_registration": body.AllowRegistration,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"allow_registration": body.AllowRegistration,
		"message":            "企业认证与注册策略已保存",
	})
}

func (s *Server) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	authMode := strings.TrimSpace(s.cfg.AuthMode)
	if authMode == "" {
		authMode = "required"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_mode":          authMode,
		"allow_registration": s.isRegistrationAllowed(r.Context()),
		"user":               p,
	})
}

func (s *Server) handleAuthRegister(w http.ResponseWriter, r *http.Request) {
	clientIP := extractClientIP(r)
	if !s.loginLimiter.Allow("reg:"+clientIP, 10, 5*time.Minute) {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{
			"error": "注册请求过于频繁，请 5 分钟后再试",
			"code":  "rate_limited",
		})
		return
	}
	if !s.isRegistrationAllowed(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error": "当前企业已关闭自助注册，请联系管理员为您创建账号",
			"code":  "registration_disabled",
		})
		return
	}
	var body struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Email       string `json:"email"`
		Password    string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求格式无效"})
		return
	}
	username := strings.TrimSpace(body.Username)
	email := strings.TrimSpace(strings.ToLower(body.Email))
	displayName := strings.TrimSpace(body.DisplayName)
	if !reValidUsername.MatchString(username) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "用户名需为 3-32 位，仅支持字母、数字、点、下划线和连字符，且以字母或数字开头"})
		return
	}
	if !reValidEmail.MatchString(email) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请输入有效的企业邮箱地址"})
		return
	}
	if displayName == "" {
		displayName = username
	}
	if err := crypto.ValidatePasswordPolicy(body.Password); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	pwHash, err := crypto.HashPassword(body.Password)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	var exists int
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users WHERE LOWER(username)=LOWER($1)`, username).Scan(&exists); err == nil && exists > 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "该用户名已被注册，请更换用户名"})
		return
	}
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users WHERE LOWER(email)=LOWER($1)`, email).Scan(&exists); err == nil && exists > 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "该邮箱已被注册，请直接登录或更换邮箱"})
		return
	}
	role := "member"
	var totalUsers int
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users`).Scan(&totalUsers); err == nil && totalUsers == 0 {
		role = "super_admin"
	}
	uid := "user-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO users (id, username, display_name, email, department_id, role, status, monthly_budget_usd, used_budget_usd, password_hash, must_change_password, password_updated_at, last_login_at)
		VALUES ($1,$2,$3,$4,'dept-root',$5,'active',30.0,0,$6,FALSE,NOW(),NOW())
	`, uid, username, displayName, email, role, pwHash)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "创建账号失败：" + err.Error()})
		return
	}
	p, ok := s.loadPrincipalFromDB(r.Context(), uid, "jwt")
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "读取新账号信息失败"})
		return
	}
	token, err := SignPrincipalTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 7*24*time.Hour)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	refreshToken, _ := SignRefreshTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 30*24*time.Hour)
	s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_register", "user", p.UserID, map[string]any{
		"username": p.Username, "email": p.Email, "role": p.Role, "ip": clientIP,
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"token":         token,
		"refresh_token": refreshToken,
		"expires_in":    7 * 24 * 3600,
		"user":          p,
	})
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
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请输入用户名或邮箱"})
		return
	}
	if body.Password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"error": "请输入登录密码",
			"code":  "password_required",
		})
		return
	}
	lockKey := strings.ToLower(ident)
	if locked, retrySec := s.accountLocker.Check(lockKey); locked {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{
			"error":               fmt.Sprintf("连续输错密码次数过多，账号已临时锁定，请 %d 秒后重试", retrySec),
			"code":                "account_locked",
			"retry_after_seconds": retrySec,
		})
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
	if !ok || strings.TrimSpace(storedHash) == "" || !crypto.VerifyPassword(body.Password, storedHash) {
		locked, remaining, retrySec := s.accountLocker.RecordFailure(lockKey, 5, 5*time.Minute)
		if ok {
			s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_login_failed", "user", p.UserID, map[string]any{
				"reason": "invalid_password", "ip": clientIP, "locked": locked,
			})
		}
		if locked {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"error":               fmt.Sprintf("连续输错密码 5 次，账号已临时锁定，请 %d 秒后重试", retrySec),
				"code":                "account_locked",
				"retry_after_seconds": retrySec,
			})
			return
		}
		msg := "账号或密码错误，请检查后重试"
		if remaining > 0 && remaining <= 3 {
			msg = fmt.Sprintf("账号或密码错误（连续输错 %d 次后将临时锁定 5 分钟）", remaining)
		}
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"error":              msg,
			"code":               "invalid_credentials",
			"remaining_attempts": remaining,
		})
		return
	}
	if p.Status == "disabled" {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error": "该账号已离职停权，禁止签发登录令牌",
			"code":  "user_disabled",
		})
		return
	}
	s.accountLocker.Reset(lockKey)
	if s.store != nil && s.store.Pool != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET last_login_at = NOW() WHERE id = $1`, p.UserID)
		p.LastLoginAt = time.Now().UTC().Format(time.RFC3339)
	}
	token, err := SignPrincipalTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 7*24*time.Hour)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	refreshToken, _ := SignRefreshTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 30*24*time.Hour)
	s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_login", "user", p.UserID, map[string]any{
		"role": p.Role, "department_id": p.DepartmentID, "password_verified": true, "ip": clientIP,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"token":         token,
		"refresh_token": refreshToken,
		"expires_in":    7 * 24 * 3600,
		"user":          p,
	})
}

func (s *Server) handleAuthRefresh(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RefreshToken string `json:"refresh_token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.RefreshToken) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "refresh_token is required"})
		return
	}
	claims, err := VerifyRefreshToken(s.cfg.MasterKey, body.RefreshToken)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"error": "刷新令牌无效或已过期，请重新登录",
			"code":  "invalid_refresh_token",
		})
		return
	}
	p, ok := s.loadPrincipalFromDB(r.Context(), claims.Sub, "jwt")
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "账号不存在", "code": "user_not_found"})
		return
	}
	if p.Status == "disabled" {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "该账号已离职停权", "code": "user_disabled"})
		return
	}
	if !IsTokenVersionValid(claims.Tv, p.TokenVersion) {
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"error": "登录会话已被吊销或密码已变更，请重新登录",
			"code":  "token_revoked",
		})
		return
	}
	token, err := SignPrincipalTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 7*24*time.Hour)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	refreshToken, _ := SignRefreshTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, p.TokenVersion, 30*24*time.Hour)
	writeJSON(w, http.StatusOK, map[string]any{
		"token":         token,
		"refresh_token": refreshToken,
		"expires_in":    7 * 24 * 3600,
		"user":          p,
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
	if body.ClearPassword {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "出于企业安全规范，禁止清空用户登录密码"})
		return
	}
	targetUID := strings.TrimSpace(body.UserID)
	if targetUID == "" {
		targetUID = p.UserID
	}
	isSelf := targetUID == p.UserID
	if !isSelf && !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅企业超级管理员可重置其他员工的登录密码"})
		return
	}
	if err := crypto.ValidatePasswordPolicy(body.NewPassword); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if isSelf {
		var curHash string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(password_hash,'') FROM users WHERE id=$1`, targetUID).Scan(&curHash)
		if strings.TrimSpace(curHash) != "" {
			if body.CurrentPassword == "" || !crypto.VerifyPassword(body.CurrentPassword, curHash) {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "当前原密码不正确"})
				return
			}
			if body.NewPassword == body.CurrentPassword {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "新密码不能与当前密码相同"})
				return
			}
		}
	}
	hashed, err := crypto.HashPassword(body.NewPassword)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	// Self-service password change clears must_change_password; admin reset flags must_change_password = TRUE
	mustChange := !isSelf
	var newTokenVer int
	err = s.store.Pool.QueryRow(r.Context(), `
		UPDATE users
		SET password_hash=$2,
		    must_change_password=$3,
		    token_version=COALESCE(token_version,1)+1,
		    password_updated_at=NOW(),
		    updated_at=NOW()
		WHERE id=$1
		RETURNING token_version
	`, targetUID, hashed, mustChange).Scan(&newTokenVer)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "auth_password_updated", "user", targetUID, map[string]any{"self_service": isSelf, "token_version": newTokenVer})
	resp := map[string]any{
		"user_id":              targetUID,
		"has_password":         true,
		"must_change_password": mustChange,
		"token_version":        newTokenVer,
	}
	if isSelf {
		if fresh, fErr := SignPrincipalTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, newTokenVer, 7*24*time.Hour); fErr == nil {
			resp["token"] = fresh
		}
		if freshRefresh, rErr := SignRefreshTokenWithVersion(s.cfg.MasterKey, p.UserID, p.Role, p.DepartmentID, newTokenVer, 30*24*time.Hour); rErr == nil {
			resp["refresh_token"] = freshRefresh
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if authz := strings.TrimSpace(r.Header.Get("Authorization")); strings.HasPrefix(strings.ToLower(authz), "bearer ") {
		if claims, err := VerifyPrincipalToken(s.cfg.MasterKey, strings.TrimSpace(authz[7:])); err == nil {
			if p, ok := s.loadPrincipalFromDB(r.Context(), claims.Sub, "jwt"); ok {
				s.audit(context.WithValue(r.Context(), principalCtxKey{}, p), r, "auth_logout", "user", p.UserID, nil)
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// handleRevokeUserSessions lets a super_admin immediately invalidate all JWT tokens previously issued to target user.
func (s *Server) handleRevokeUserSessions(w http.ResponseWriter, r *http.Request) {
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少目标员工 ID"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user_id": targetID, "token_version": 2})
		return
	}
	var newVer int
	var displayName string
	err := s.store.Pool.QueryRow(r.Context(), `
		UPDATE users
		SET token_version = COALESCE(token_version, 1) + 1, updated_at = NOW()
		WHERE id = $1
		RETURNING token_version, COALESCE(display_name, username)
	`, targetID).Scan(&newVer, &displayName)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到该员工账号"})
		return
	}
	s.audit(r.Context(), r, "revoke_user_sessions", "user", targetID, map[string]any{
		"display_name":  displayName,
		"token_version": newVer,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"user_id":       targetID,
		"display_name":  displayName,
		"token_version": newVer,
		"message":       "已立即吊销该员工的全部登录会话，对方需重新登录",
	})
}

// handleRevokeMySessions lets any authenticated employee immediately sign out across all browsers & devices.
func (s *Server) handleRevokeMySessions(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user_id": p.UserID, "token_version": p.TokenVersion + 1})
		return
	}
	var newVer int
	err := s.store.Pool.QueryRow(r.Context(), `
		UPDATE users
		SET token_version = COALESCE(token_version, 1) + 1, updated_at = NOW()
		WHERE id = $1
		RETURNING token_version
	`, p.UserID).Scan(&newVer)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "吊销登录设备失败：" + err.Error()})
		return
	}
	s.audit(r.Context(), r, "revoke_my_sessions", "user", p.UserID, map[string]any{
		"token_version": newVer,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"user_id":       p.UserID,
		"token_version": newVer,
		"message":       "已退出您的全部登录设备",
	})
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
