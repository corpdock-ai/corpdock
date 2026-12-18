package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
	"github.com/robfig/cron/v3"
)

// ==================== 1. CONNECTORS 2.0 (WorkBuddy 3-Step Wizard + Gateway Preview + Stats) ====================

func buildGatewayPreview(slug, endpointURL, authType string) map[string]any {
	u, err := url.Parse(strings.TrimSpace(endpointURL))
	host, proto, p := "", "https", "/"
	if err == nil && u != nil {
		host = u.Host
		if u.Scheme != "" {
			proto = u.Scheme
		}
		if u.Path != "" {
			p = u.Path
		}
	}
	inj := "none"
	switch authType {
	case "api_key":
		inj = "header_api_key"
	case "oauth2_code":
		inj = "oauth2_bearer"
	case "mcp_oauth21":
		inj = "mcp_oauth21_auto"
	case "self_app":
		inj = "enterprise_oidc_exchange"
	}
	return map[string]any{
		"module_name":   slug,
		"upstream_host": host,
		"proto":         proto,
		"path_prefix":   p,
		"injector_type": inj,
	}
}

func (s *Server) canAccessConnector(ctx context.Context, connID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	var depts, users []string
	var ownerUserID string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(allowed_dept_ids,'{}'), COALESCE(allowed_user_ids,'{}'), COALESCE(owner_user_id,'') FROM connectors WHERE id=$1`, connID).Scan(&depts, &users, &ownerUserID); err != nil {
		return false, false
	}
	if ownerUserID != "" {
		return true, p.UserID == ownerUserID
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	return true, canAccessSkillPrincipal(p, depts, users)
}

func maskJSONObjectValues(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(`{}`)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || len(m) == 0 {
		return raw
	}
	masked := make(map[string]any, len(m))
	for k, v := range m {
		if sv, ok := v.(string); ok && strings.TrimSpace(sv) != "" {
			masked[k] = "********"
		} else {
			masked[k] = v
		}
	}
	b, err := json.Marshal(masked)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return json.RawMessage(b)
}

func (s *Server) handleListConnectorsV7(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT c.id, c.slug, c.name, c.description, c.transport, c.endpoint_url, COALESCE(c.credential_id,''),
		       c.tool_allowlist, c.require_approval_tools, c.discovered_tools, c.last_status, c.last_error, c.last_synced_at,
		       COALESCE(c.source,'custom'), COALESCE(c.auth_type,'none'), COALESCE(c.auth_config,'{}'::jsonb),
		       COALESCE(c.homepage_url,''), COALESCE(c.custom_headers,'{}'::jsonb), COALESCE(c.timeout_sec,30),
		       COALESCE(c.allowed_dept_ids, ARRAY['dept-root']), COALESCE(c.allowed_user_ids, '{}'), c.enabled,
		       (SELECT COUNT(*) FROM connector_usage_logs u WHERE u.connector_id = c.id) AS call_count,
		       COALESCE(c.auth_scope,'enterprise'), COALESCE(c.owner_user_id,''),
		       COALESCE(uc.masked_token,''), COALESCE(uc.account_label,''), COALESCE(uc.status,'')
		FROM connectors c
		LEFT JOIN user_connector_credentials uc ON uc.connector_id = c.id AND uc.user_id = $1 AND uc.status = 'active'
		ORDER BY c.created_at DESC
	`, p.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, slug, name, desc, tr, ep, cid, lstat, lerr, src, authType, homepage string
		var authScope, ownerUserID, pMasked, pLabel, pStatus string
		var allow, hitl, disc, authCfg, customH json.RawMessage
		var lsync *time.Time
		var timeoutSec, callCnt int
		var depts, users []string
		var enabled bool
		if rows.Scan(&id, &slug, &name, &desc, &tr, &ep, &cid, &allow, &hitl, &disc, &lstat, &lerr, &lsync,
			&src, &authType, &authCfg, &homepage, &customH, &timeoutSec, &depts, &users, &enabled, &callCnt,
			&authScope, &ownerUserID, &pMasked, &pLabel, &pStatus) == nil {
			if ownerUserID != "" && ownerUserID != p.UserID && !p.IsSuperAdmin() {
				continue
			}
			if !canAccessSkillPrincipal(p, depts, users) {
				continue
			}
			safeAuthCfg := authCfg
			safeCustomH := customH
			if !p.IsSuperAdmin() {
				safeAuthCfg = maskJSONObjectValues(authCfg)
				safeCustomH = maskJSONObjectValues(customH)
			}
			items = append(items, map[string]any{
				"id": id, "slug": slug, "name": name, "description": desc, "transport": tr,
				"endpoint_url": ep, "credential_id": cid, "tool_allowlist": allow,
				"require_approval_tools": hitl, "discovered_tools": disc,
				"last_status": lstat, "last_error": lerr, "last_synced_at": lsync,
				"source": src, "auth_type": authType, "auth_config": safeAuthCfg,
				"auth_scope": authScope, "owner_user_id": ownerUserID,
				"personal_bound":        pStatus == "active" && pMasked != "",
				"personal_masked_token": pMasked, "personal_account_label": pLabel,
				"homepage_url": homepage, "custom_headers": safeCustomH, "timeout_sec": timeoutSec,
				"allowed_dept_ids": depts, "allowed_user_ids": users, "enabled": enabled,
				"call_count": callCnt, "invoke_count": callCnt,
				"gateway_route": "/gateway/mcp/" + slug, "gateway": buildGatewayPreview(slug, ep, authType),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateConnectorV7(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name                 string          `json:"name"`
		Slug                 string          `json:"slug"`
		Description          string          `json:"description"`
		HomepageURL          string          `json:"homepage_url"`
		Transport            string          `json:"transport"`
		EndpointURL          string          `json:"endpoint_url"`
		AuthType             string          `json:"auth_type"`
		AuthScope            string          `json:"auth_scope"` // enterprise | personal
		IsPrivate            bool            `json:"is_private"`
		AuthConfig           json.RawMessage `json:"auth_config"`
		CredentialID         string          `json:"credential_id"`
		CustomHeaders        json.RawMessage `json:"custom_headers"`
		TimeoutSec           int             `json:"timeout_sec"`
		ToolAllowlist        []string        `json:"tool_allowlist"`
		RequireApprovalTools []string        `json:"require_approval_tools"`
		AllowedDeptIDs       []string        `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	if body.EndpointURL != "" {
		if err := security.ValidateServiceEndpointURL(body.EndpointURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	id := "conn-" + uuid.NewString()[:8]
	slug := strings.TrimSpace(body.Slug)
	if slug == "" {
		slug = "enterprise_" + id[5:]
	} else if !strings.HasPrefix(slug, "enterprise_") {
		slug = "enterprise_" + slug
	}
	if body.Transport == "" || body.Transport == "http" {
		body.Transport = "streamable_http"
	}
	if body.AuthType == "" {
		body.AuthType = "none"
	}
	authScope := strings.ToLower(strings.TrimSpace(body.AuthScope))
	if authScope != "personal" {
		authScope = "enterprise"
	}
	ownerUserID := ""
	if body.IsPrivate {
		authScope = "personal"
	}
	if body.TimeoutSec <= 0 {
		body.TimeoutSec = 30
	}
	p := PrincipalFromContext(r.Context())
	if body.IsPrivate {
		ownerUserID = p.UserID
	}
	scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
	if scopeErr != nil {
		s.audit(r.Context(), r, "rbac_denied", "connector", "create", map[string]any{"requested_depts": body.AllowedDeptIDs})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	allowJSON, _ := json.Marshal(nonNilSlice(body.ToolAllowlist))
	hitlJSON, _ := json.Marshal(nonNilSlice(body.RequireApprovalTools))
	authCfg := defaultJSONObj(body.AuthConfig)
	customH := defaultJSONObj(body.CustomHeaders)
	var cid *string
	if body.CredentialID != "" {
		cid = &body.CredentialID
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO connectors (id, slug, name, description, homepage_url, transport, endpoint_url, source, auth_type, auth_scope, owner_user_id, auth_config, credential_id, custom_headers, timeout_sec, tool_allowlist, require_approval_tools, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6,$7,'custom',$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15::jsonb,$16::jsonb,$17)
	`, id, slug, body.Name, body.Description, body.HomepageURL, body.Transport, body.EndpointURL, body.AuthType, authScope, ownerUserID, authCfg, cid, customH, body.TimeoutSec, string(allowJSON), string(hitlJSON), body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_connector", "connector", id, map[string]any{"name": body.Name, "slug": slug, "auth_type": body.AuthType, "auth_scope": authScope})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "slug": slug, "name": body.Name, "auth_scope": authScope, "gateway": buildGatewayPreview(slug, body.EndpointURL, body.AuthType)})
}

func (s *Server) handleUpdateConnectorV7(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessConnector(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门专属 MCP 连接器"})
		return
	}
	var body struct {
		Name                 string          `json:"name"`
		Description          *string         `json:"description"`
		HomepageURL          *string         `json:"homepage_url"`
		Transport            string          `json:"transport"`
		EndpointURL          string          `json:"endpoint_url"`
		AuthType             string          `json:"auth_type"`
		AuthScope            string          `json:"auth_scope"`
		AuthConfig           json.RawMessage `json:"auth_config"`
		CredentialID         *string         `json:"credential_id"`
		CustomHeaders        json.RawMessage `json:"custom_headers"`
		TimeoutSec           *int            `json:"timeout_sec"`
		ToolAllowlist        []string        `json:"tool_allowlist"`
		RequireApprovalTools []string        `json:"require_approval_tools"`
		AllowedDeptIDs       []string        `json:"allowed_dept_ids"`
		Enabled              *bool           `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.EndpointURL != "" {
		if err := security.ValidateServiceEndpointURL(body.EndpointURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if len(body.AllowedDeptIDs) > 0 {
		p := PrincipalFromContext(r.Context())
		scopedDepts, scopeErr := resolveManagedDeptScope(p, body.AllowedDeptIDs)
		if scopeErr != nil {
			s.audit(r.Context(), r, "rbac_denied", "connector", id, map[string]any{"requested_depts": body.AllowedDeptIDs})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
			return
		}
		body.AllowedDeptIDs = scopedDepts
	}
	var allowPtr, hitlPtr, authPtr, hdrPtr *string
	if body.ToolAllowlist != nil {
		b, _ := json.Marshal(body.ToolAllowlist)
		str := string(b)
		allowPtr = &str
	}
	if body.RequireApprovalTools != nil {
		b, _ := json.Marshal(body.RequireApprovalTools)
		str := string(b)
		hitlPtr = &str
	}
	if len(body.AuthConfig) > 0 {
		str := string(body.AuthConfig)
		authPtr = &str
	}
	if len(body.CustomHeaders) > 0 {
		str := string(body.CustomHeaders)
		hdrPtr = &str
	}
	var cid any
	if body.CredentialID != nil {
		if *body.CredentialID == "" {
			cid = nil
		} else {
			cid = *body.CredentialID
		}
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE connectors
		SET name=COALESCE(NULLIF($2,''), name),
		    description=COALESCE($3, description),
		    homepage_url=COALESCE($4, homepage_url),
		    transport=COALESCE(NULLIF($5,''), transport),
		    endpoint_url=COALESCE(NULLIF($6,''), endpoint_url),
		    auth_type=COALESCE(NULLIF($7,''), auth_type),
		    auth_scope=COALESCE(NULLIF($17,''), auth_scope),
		    auth_config=COALESCE($8::jsonb, auth_config),
		    credential_id=CASE WHEN $9 THEN $10 ELSE credential_id END,
		    custom_headers=COALESCE($11::jsonb, custom_headers),
		    timeout_sec=COALESCE($12, timeout_sec),
		    tool_allowlist=COALESCE($13::jsonb, tool_allowlist),
		    require_approval_tools=COALESCE($14::jsonb, require_approval_tools),
		    allowed_dept_ids=COALESCE($15, allowed_dept_ids),
		    enabled=COALESCE($16, enabled),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.Description, body.HomepageURL, body.Transport, body.EndpointURL, body.AuthType, authPtr, body.CredentialID != nil, cid, hdrPtr, body.TimeoutSec, allowPtr, hitlPtr, body.AllowedDeptIDs, body.Enabled, strings.ToLower(strings.TrimSpace(body.AuthScope)))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_connector", "connector", id, map[string]any{"enabled": body.Enabled, "auth_scope": body.AuthScope})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleUpsertPersonalConnectorCred(w http.ResponseWriter, r *http.Request) {
	connID := r.PathValue("id")
	exists, allowed := s.canAccessConnector(r.Context(), connID)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权绑定该 MCP 连接器的个人凭证"})
		return
	}
	var body struct {
		Token        string `json:"token"`
		AccountLabel string `json:"account_label"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Token) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "token is required"})
		return
	}
	tok := strings.TrimSpace(body.Token)
	enc, err := s.vault.Encrypt(tok)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	masked := crypto.Mask(tok)
	p := PrincipalFromContext(r.Context())
	credID := "ucc-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO user_connector_credentials (id, user_id, connector_id, encrypted_token, masked_token, account_label, status, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,'active',NOW())
		ON CONFLICT (user_id, connector_id)
		DO UPDATE SET encrypted_token=$4, masked_token=$5, account_label=$6, status='active', updated_at=NOW()
	`, credID, p.UserID, connID, enc, masked, strings.TrimSpace(body.AccountLabel))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "bind_personal_mcp_cred", "connector", connID, map[string]any{"user_id": p.UserID, "account_label": body.AccountLabel})
	writeJSON(w, http.StatusOK, map[string]any{
		"status":        "bound",
		"connector_id":  connID,
		"masked_token":  masked,
		"account_label": strings.TrimSpace(body.AccountLabel),
	})
}

func (s *Server) handleDeletePersonalConnectorCred(w http.ResponseWriter, r *http.Request) {
	connID := r.PathValue("id")
	p := PrincipalFromContext(r.Context())
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM user_connector_credentials WHERE user_id=$1 AND connector_id=$2`, p.UserID, connID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "unbind_personal_mcp_cred", "connector", connID, map[string]any{"user_id": p.UserID})
	writeJSON(w, http.StatusOK, map[string]any{"status": "unbound", "connector_id": connID})
}

func (s *Server) handleDeleteConnectorV7(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	exists, allowed := s.canAccessConnector(r.Context(), id)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "connector not found"})
		return
	}
	if !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门专属 MCP 连接器"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE approval_requests SET status='expired', tool_output='连接器已删除，审批单自动取消', resolved_at=NOW() WHERE connector_id=$1 AND status='pending'`, id)
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM connectors WHERE id=$1`, id)
	s.audit(r.Context(), r, "delete_connector", "connector", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleConnectorStats(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT c.id, c.name, COALESCE(c.source,'custom'), c.auth_type,
		       COALESCE(c.allowed_dept_ids, ARRAY['dept-root']::text[]),
		       COALESCE(c.owner_user_id, ''),
		       COUNT(u.id) AS call_count,
		       COUNT(DISTINCT u.user_id) AS unique_users,
		       COALESCE(AVG(u.duration_ms)::int, 0) AS avg_ms
		FROM connectors c
		LEFT JOIN connector_usage_logs u ON u.connector_id = c.id
		GROUP BY c.id, c.name, c.source, c.auth_type, c.allowed_dept_ids, c.owner_user_id
		ORDER BY call_count DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	totalCalls := 0
	for rows.Next() {
		var id, name, src, at, ownerID string
		var allowedDepts []string
		var cnt, uniq, avgMs int
		if rows.Scan(&id, &name, &src, &at, &allowedDepts, &ownerID, &cnt, &uniq, &avgMs) == nil {
			if !p.IsSuperAdmin() {
				if ownerID != "" && ownerID != p.UserID {
					continue
				}
				if !canAccessSkillPrincipal(p, allowedDepts, nil) {
					continue
				}
			}
			totalCalls += cnt
			items = append(items, map[string]any{
				"connector_id": id, "connector_name": name, "source": src, "auth_type": at,
				"call_count": cnt, "unique_users": uniq, "avg_duration_ms": avgMs,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"total_calls": totalCalls, "items": items})
}

// ==================== 2. CREDENTIALS 2.0 (Usage References + Delete + Status) ====================

func (s *Server) handleDeleteCredential(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM credentials WHERE id=$1`, id)
	s.audit(r.Context(), r, "delete_credential", "credential", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// ==================== 3. AUTOMATIONS 2.0 (Update / Delete / Run Logs / Signed Webhook Test) ====================

func validateCronExpr(expr string) error {
	e := strings.TrimSpace(expr)
	if e == "" {
		return fmt.Errorf("Cron 表达式不能为空")
	}
	if _, err := cron.ParseStandard(e); err != nil {
		return fmt.Errorf("Cron 表达式格式非法（需 5 位标准格式如 '0 9 * * 1-5'）：%w", err)
	}
	return nil
}

func validateWebhookTargets(targets []gov.WebhookTarget) error {
	for _, t := range targets {
		u := strings.TrimSpace(t.URL)
		if u == "" {
			continue
		}
		if err := security.ValidateServiceEndpointURL(u); err != nil {
			return fmt.Errorf("Webhook 地址不安全 (%s)：%w", u, err)
		}
	}
	return nil
}

func maskWebhookTargetsJSON(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return raw
	}
	var targets []gov.WebhookTarget
	if err := json.Unmarshal(raw, &targets); err != nil {
		return raw
	}
	for i := range targets {
		if strings.TrimSpace(targets[i].Secret) != "" {
			targets[i].Secret = "********"
		}
	}
	b, err := json.Marshal(targets)
	if err != nil {
		return raw
	}
	return json.RawMessage(b)
}

func (s *Server) canAccessAutomationTask(ctx context.Context, taskID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		return false, false
	}
	var aid string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(agent_id,'') FROM automation_tasks WHERE id=$1`, taskID).Scan(&aid); err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	if aid == "" {
		return true, false
	}
	agExists, agAllowed := s.canAccessAgent(ctx, aid)
	if agExists && !agAllowed {
		return true, false
	}
	return true, true
}

func (s *Server) canAccessEmbedChannel(ctx context.Context, channelID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		return false, false
	}
	var aid string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(agent_id,'') FROM embed_channels WHERE id=$1`, channelID).Scan(&aid); err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	if aid == "" {
		return true, false
	}
	agExists, agAllowed := s.canAccessAgent(ctx, aid)
	if agExists && !agAllowed {
		return true, false
	}
	return true, true
}

func (s *Server) handleListAutomationsV7(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT t.id, t.name, COALESCE(t.agent_id,''), COALESCE(a.name,''), t.cron_expr, COALESCE(t.schedule_preset,'custom'),
		       t.prompt, COALESCE(t.push_channels,'["web"]'::jsonb), COALESCE(t.webhook_targets,'[]'::jsonb), t.enabled,
		       t.last_run_at, COALESCE(t.last_status,'idle'), t.next_run_at,
		       (SELECT COUNT(*) FROM automation_runs r WHERE r.automation_id = t.id) AS run_count
		FROM automation_tasks t
		LEFT JOIN agents a ON a.id = t.agent_id
		ORDER BY t.created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, aid, aname, expr, preset, prompt, lstat string
		var pushChRaw, whRaw json.RawMessage
		var enabled bool
		var lrun, nrun *time.Time
		var runCnt int
		if rows.Scan(&id, &name, &aid, &aname, &expr, &preset, &prompt, &pushChRaw, &whRaw, &enabled, &lrun, &lstat, &nrun, &runCnt) == nil {
			if !p.IsSuperAdmin() {
				if aid == "" {
					continue
				}
				if agExists, agAllowed := s.canAccessAgent(r.Context(), aid); agExists && !agAllowed {
					continue
				}
			}
			if !p.IsDeptOrSuperAdmin() {
				whRaw = maskWebhookTargetsJSON(whRaw)
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "agent_id": aid, "agent_name": aname,
				"cron_expr": expr, "schedule_preset": preset, "prompt": prompt,
				"push_channels": pushChRaw, "webhook_targets": whRaw, "enabled": enabled,
				"last_run_at": lrun, "last_status": lstat, "next_run_at": nrun, "run_count": runCnt,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateAutomationV7(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name           string              `json:"name"`
		AgentID        string              `json:"agent_id"`
		CronExpr       string              `json:"cron_expr"`
		SchedulePreset string              `json:"schedule_preset"`
		Prompt         string              `json:"prompt"`
		PushChannels   []string            `json:"push_channels"`
		WebhookTargets []gov.WebhookTarget `json:"webhook_targets"`
		Enabled        *bool               `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.Prompt == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name and prompt are required"})
		return
	}
	if strings.TrimSpace(body.CronExpr) == "" {
		body.CronExpr = "0 9 * * 1-5"
	}
	if err := validateCronExpr(body.CronExpr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateWebhookTargets(body.WebhookTargets); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if body.SchedulePreset == "" {
		body.SchedulePreset = "custom"
	}
	if len(body.PushChannels) == 0 {
		body.PushChannels = []string{"web"}
	}
	pcJSON, _ := json.Marshal(body.PushChannels)
	whJSON, _ := json.Marshal(body.WebhookTargets)
	if len(whJSON) == 0 || string(whJSON) == "null" {
		whJSON = []byte("[]")
	}
	en := true
	if body.Enabled != nil {
		en = *body.Enabled
	}
	id := "auto-" + uuid.NewString()[:8]
	var agentPtr any
	if aid := strings.TrimSpace(body.AgentID); aid != "" && s.store != nil {
		exists, allowed := s.canAccessAgent(r.Context(), aid)
		if !exists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指定的智能体不存在，请重新选择"})
			return
		}
		if p := PrincipalFromContext(r.Context()); !p.IsSuperAdmin() && !allowed {
			s.audit(r.Context(), r, "rbac_denied", "automation", id, map[string]any{"agent_id": aid})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属智能体绑定到定时任务"})
			return
		}
		agentPtr = aid
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO automation_tasks (id, name, agent_id, cron_expr, schedule_preset, prompt, push_channels, webhook_targets, enabled)
		VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)
	`, id, body.Name, agentPtr, body.CronExpr, body.SchedulePreset, body.Prompt, string(pcJSON), string(whJSON), en)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(r.Context())
	}
	s.audit(r.Context(), r, "create_automation", "automation", id, map[string]any{"name": body.Name, "cron": body.CronExpr})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdateAutomationV7(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessAutomationTask(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "automation", id, map[string]any{"action": "update_automation"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门或超管专属的定时任务"})
		return
	}
	var body struct {
		Name           string              `json:"name"`
		AgentID        string              `json:"agent_id"`
		CronExpr       string              `json:"cron_expr"`
		SchedulePreset string              `json:"schedule_preset"`
		Prompt         string              `json:"prompt"`
		PushChannels   []string            `json:"push_channels"`
		WebhookTargets []gov.WebhookTarget `json:"webhook_targets"`
		Enabled        *bool               `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if strings.TrimSpace(body.CronExpr) != "" {
		if err := validateCronExpr(body.CronExpr); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if body.WebhookTargets != nil {
		if err := validateWebhookTargets(body.WebhookTargets); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if aid := strings.TrimSpace(body.AgentID); aid != "" {
		if p := PrincipalFromContext(r.Context()); !p.IsSuperAdmin() && s.store != nil {
			if exists, allowed := s.canAccessAgent(r.Context(), aid); exists && !allowed {
				s.audit(r.Context(), r, "rbac_denied", "automation", id, map[string]any{"agent_id": aid})
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属智能体绑定到定时任务"})
				return
			}
		}
	}
	var pcPtr, whPtr *string
	if body.PushChannels != nil {
		b, _ := json.Marshal(body.PushChannels)
		str := string(b)
		pcPtr = &str
	}
	if body.WebhookTargets != nil {
		b, _ := json.Marshal(body.WebhookTargets)
		str := string(b)
		whPtr = &str
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE automation_tasks
		SET name=COALESCE(NULLIF($2,''), name),
		    agent_id=COALESCE(NULLIF($3,''), agent_id),
		    cron_expr=COALESCE(NULLIF($4,''), cron_expr),
		    schedule_preset=COALESCE(NULLIF($5,''), schedule_preset),
		    prompt=COALESCE(NULLIF($6,''), prompt),
		    push_channels=COALESCE($7::jsonb, push_channels),
		    webhook_targets=COALESCE($8::jsonb, webhook_targets),
		    enabled=COALESCE($9, enabled)
		WHERE id=$1
	`, id, body.Name, body.AgentID, body.CronExpr, body.SchedulePreset, body.Prompt, pcPtr, whPtr, body.Enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(r.Context())
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteAutomationV7(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessAutomationTask(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "automation", id, map[string]any{"action": "delete_automation"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门或超管专属的定时任务"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM automation_tasks WHERE id=$1`, id)
	if s.scheduler != nil {
		_ = s.scheduler.Reload(r.Context())
	}
	s.audit(r.Context(), r, "delete_automation", "automation", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleListAutomationRuns(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessAutomationTask(r.Context(), id); exists && !allowed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权查看其他部门定时任务的执行历史"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, automation_id, agent_id, session_id, trace_id, trigger_type, status, duration_ms,
		       result_summary, error_msg, webhook_status, webhook_detail, created_at, finished_at
		FROM automation_runs WHERE automation_id=$1 ORDER BY created_at DESC LIMIT 50
	`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var rid, aid, agid, sid, tid, trig, st, sum, emsg, whst string
		var dur int
		var whDet json.RawMessage
		var cts time.Time
		var fts *time.Time
		if rows.Scan(&rid, &aid, &agid, &sid, &tid, &trig, &st, &dur, &sum, &emsg, &whst, &whDet, &cts, &fts) == nil {
			items = append(items, map[string]any{
				"id": rid, "automation_id": aid, "agent_id": agid, "session_id": sid, "trace_id": tid,
				"trigger_type": trig, "status": st, "duration_ms": dur, "result_summary": sum,
				"error_msg": emsg, "webhook_status": whst, "webhook_detail": whDet,
				"created_at": cts, "finished_at": fts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleTestAutomationWebhook(w http.ResponseWriter, r *http.Request) {
	autoID := r.PathValue("id")
	var body struct {
		URL     string            `json:"url"`
		Secret  string            `json:"secret"`
		Headers map[string]string `json:"headers"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	var targets []gov.WebhookTarget
	taskName := "CorpDock Webhook 连通测试"
	if strings.TrimSpace(body.URL) != "" {
		targets = []gov.WebhookTarget{
			{Type: "webhook", URL: strings.TrimSpace(body.URL), Secret: body.Secret, Events: []string{"task.completed", "success"}, Headers: body.Headers},
		}
	} else if autoID != "" && s.store != nil {
		var whRaw json.RawMessage
		var dbName string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT name, COALESCE(webhook_targets,'[]'::jsonb) FROM automation_tasks WHERE id=$1`, autoID).Scan(&dbName, &whRaw); err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "automation task not found"})
			return
		}
		if strings.TrimSpace(dbName) != "" {
			taskName = dbName
		}
		_ = json.Unmarshal(whRaw, &targets)
		for i := range targets {
			if len(targets[i].Events) == 0 {
				targets[i].Events = []string{"success"}
			} else {
				targets[i].Events = append(targets[i].Events, "success")
			}
		}
	}
	if len(targets) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "该定时任务尚未配置 Webhook 推送目标，或请求未传入 url"})
		return
	}
	if err := validateWebhookTargets(targets); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	st, det := gov.DeliverAutomationWebhooks(r.Context(), targets, gov.WebhookPayload{
		Event: "task_success", TaskID: firstNonEmptyLocal(autoID, "test-ping"), TaskName: taskName, RunID: "run-ping",
		Status: "success", Result: "CorpDock HMAC-SHA256 签名投递测试成功", DurationMs: 42, Timestamp: time.Now().UnixMilli(),
	}, false)
	writeJSON(w, http.StatusOK, map[string]any{"ok": st == "success", "status": st, "details": det, "results": det})
}

// ==================== 4. CUSTOM SLASH COMMANDS (/指令) ====================

func (s *Server) handleListCommands(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, name, description, prompt_template, kb_ids, include_files, enabled, updated_at
		FROM custom_commands ORDER BY name ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, desc, prompt string
		var kbIDs []string
		var incFiles, enabled bool
		var ts time.Time
		if rows.Scan(&id, &name, &desc, &prompt, &kbIDs, &incFiles, &enabled, &ts) == nil {
			if kbIDs == nil {
				kbIDs = []string{}
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "description": desc, "prompt_template": prompt,
				"kb_ids": kbIDs, "include_files": incFiles, "enabled": enabled, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateCommand(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name           string   `json:"name"`
		Description    string   `json:"description"`
		PromptTemplate string   `json:"prompt_template"`
		KBIDs          []string `json:"kb_ids"`
		IncludeFiles   bool     `json:"include_files"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" || strings.TrimSpace(body.PromptTemplate) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指令名称和提示词模板必填"})
		return
	}
	for _, kbID := range body.KBIDs {
		kbID = strings.TrimSpace(kbID)
		if kbID != "" && !s.canAccessKB(r.Context(), kbID) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属知识库绑定到快捷指令: " + kbID})
			return
		}
	}
	name := strings.TrimPrefix(strings.TrimSpace(body.Name), "/")
	id := "cmd-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO custom_commands (id, name, description, prompt_template, kb_ids, include_files, enabled)
		VALUES ($1,$2,$3,$4,$5,$6,TRUE)
	`, id, name, body.Description, body.PromptTemplate, nonNilSlice(body.KBIDs), body.IncludeFiles)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_command", "custom_command", id, map[string]any{"name": name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": name})
}

func (s *Server) canManageCommand(ctx context.Context, cmdID string) (exists bool, allowed bool) {
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		return false, false
	}
	var existingKBs []string
	if err := s.store.Pool.QueryRow(ctx, `SELECT COALESCE(kb_ids, '{}'::text[]) FROM custom_commands WHERE id=$1`, cmdID).Scan(&existingKBs); err != nil {
		return false, false
	}
	if p.IsSuperAdmin() {
		return true, true
	}
	for _, kbID := range existingKBs {
		kbID = strings.TrimSpace(kbID)
		if kbID != "" && !s.canAccessKB(ctx, kbID) {
			return true, false
		}
	}
	return true, true
}

func (s *Server) handleUpdateCommand(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canManageCommand(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "custom_command", id, map[string]any{"action": "update_command"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改绑定其他部门受限知识库的快捷指令"})
		return
	}
	var body struct {
		Name           string   `json:"name"`
		Description    *string  `json:"description"`
		PromptTemplate string   `json:"prompt_template"`
		KBIDs          []string `json:"kb_ids"`
		IncludeFiles   *bool    `json:"include_files"`
		Enabled        *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	for _, kbID := range body.KBIDs {
		kbID = strings.TrimSpace(kbID)
		if kbID != "" && !s.canAccessKB(r.Context(), kbID) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属知识库绑定到快捷指令: " + kbID})
			return
		}
	}
	name := strings.TrimPrefix(strings.TrimSpace(body.Name), "/")
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE custom_commands
		SET name=COALESCE(NULLIF($2,''), name),
		    description=COALESCE($3, description),
		    prompt_template=COALESCE(NULLIF($4,''), prompt_template),
		    kb_ids=COALESCE($5, kb_ids),
		    include_files=COALESCE($6, include_files),
		    enabled=COALESCE($7, enabled),
		    updated_at=NOW()
		WHERE id=$1
	`, id, name, body.Description, body.PromptTemplate, body.KBIDs, body.IncludeFiles, body.Enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteCommand(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canManageCommand(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "custom_command", id, map[string]any{"action": "delete_command"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除绑定其他部门受限知识库的快捷指令"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM custom_commands WHERE id=$1`, id)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// ==================== 5. CROSS-SESSION LONG-TERM MEMORY (WorkBuddy + WeKnora) ====================

func (s *Server) handleListMemories(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	uid := strings.TrimSpace(r.URL.Query().Get("user_id"))
	if !p.IsSuperAdmin() || uid == "" {
		uid = p.UserID
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, user_id, category, content, status, source, updated_at
		FROM user_memories WHERE user_id=$1 AND status <> 'rejected'
		ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, updated_at DESC
	`, uid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, u, cat, content, st, src string
		var ts time.Time
		if rows.Scan(&id, &u, &cat, &content, &st, &src, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "user_id": u, "category": cat, "content": content, "status": st, "source": src, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateMemory(w http.ResponseWriter, r *http.Request) {
	var body struct {
		UserID   string `json:"user_id"`
		Category string `json:"category"`
		Content  string `json:"content"`
		Source   string `json:"source"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Content) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content is required"})
		return
	}
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() || body.UserID == "" {
		body.UserID = p.UserID
	}
	if body.Category == "" {
		body.Category = "preference"
	}
	if body.Source == "" {
		body.Source = "manual"
	}
	id := "mem-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO user_memories (id, user_id, category, content, status, source)
		VALUES ($1,$2,$3,$4,'active',$5)
	`, id, body.UserID, body.Category, strings.TrimSpace(body.Content), body.Source)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) handleUpdateMemory(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	if !p.IsSuperAdmin() {
		var ownerID string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(user_id,'') FROM user_memories WHERE id=$1`, id).Scan(&ownerID); err == nil && ownerID != p.UserID {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他员工的个人记忆"})
			return
		}
	}
	var body struct {
		Category string `json:"category"`
		Content  string `json:"content"`
		Status   string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if p.IsSuperAdmin() {
		_, _ = s.store.Pool.Exec(r.Context(), `
			UPDATE user_memories
			SET category=COALESCE(NULLIF($2,''), category),
			    content=COALESCE(NULLIF($3,''), content),
			    status=COALESCE(NULLIF($4,''), status),
			    updated_at=NOW()
			WHERE id=$1
		`, id, body.Category, body.Content, body.Status)
	} else {
		_, _ = s.store.Pool.Exec(r.Context(), `
			UPDATE user_memories
			SET category=COALESCE(NULLIF($2,''), category),
			    content=COALESCE(NULLIF($3,''), content),
			    status=COALESCE(NULLIF($4,''), status),
			    updated_at=NOW()
			WHERE id=$1 AND user_id=$5
		`, id, body.Category, body.Content, body.Status, p.UserID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteMemory(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	if !p.IsSuperAdmin() {
		var ownerID string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(user_id,'') FROM user_memories WHERE id=$1`, id).Scan(&ownerID); err == nil && ownerID != p.UserID {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他员工的个人记忆"})
			return
		}
		_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM user_memories WHERE id=$1 AND user_id=$2`, id, p.UserID)
	} else {
		_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM user_memories WHERE id=$1`, id)
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleImportMemories(w http.ResponseWriter, r *http.Request) {
	var body struct {
		UserID  string `json:"user_id"`
		RawText string `json:"raw_text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.RawText) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "raw_text is required"})
		return
	}
	const maxMemoryImportBytes = 128 * 1024
	const maxMemoryImportLines = 200
	if len(body.RawText) > maxMemoryImportBytes {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次导入记忆文本不能超过 128 KiB"})
		return
	}
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() || body.UserID == "" {
		body.UserID = p.UserID
	}
	count := 0
	for _, line := range strings.Split(body.RawText, "\n") {
		if count >= maxMemoryImportLines {
			break
		}
		line = strings.TrimSpace(strings.TrimLeft(line, "-*•0123456789. "))
		if len([]rune(line)) < 4 {
			continue
		}
		if len([]rune(line)) > 500 {
			line = string([]rune(line)[:500])
		}
		_, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO user_memories (id, user_id, category, content, status, source)
			VALUES ($1,$2,'preference',$3,'active','imported')
		`, "mem-"+uuid.NewString()[:8], body.UserID, line)
		if err == nil {
			count++
		}
	}
	writeJSON(w, http.StatusCreated, map[string]any{"imported": count, "max_per_import": maxMemoryImportLines})
}

func (s *Server) handleExportMemories(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	uid := strings.TrimSpace(r.URL.Query().Get("user_id"))
	if !p.IsSuperAdmin() || uid == "" {
		uid = p.UserID
	}
	rows, _ := s.store.Pool.Query(r.Context(), `SELECT id, category, content, status, source, updated_at FROM user_memories WHERE user_id=$1 ORDER BY updated_at DESC`, uid)
	items := make([]map[string]any, 0)
	if rows != nil {
		defer rows.Close()
		for rows.Next() {
			var id, cat, content, st, src string
			var ts time.Time
			if rows.Scan(&id, &cat, &content, &st, &src, &ts) == nil {
				items = append(items, map[string]any{"id": id, "category": cat, "content": content, "status": st, "source": src, "updated_at": ts})
			}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="corpdock-memories-%s.json"`, sanitizeDownloadFilename(uid)))
	_ = json.NewEncoder(w).Encode(map[string]any{"user_id": uid, "exported_at": time.Now().UTC(), "memories": items})
}

// ==================== 6. WEKNORA-STYLE WEB EMBED CHANNELS (/embed/{id}) ====================

var (
	embedRateMu      sync.Mutex
	embedRateBuckets = map[string][]time.Time{}
)

const maxEmbedRateBuckets = 4096

func allowEmbedRate(key string, limitPerMin int) bool {
	if limitPerMin <= 0 {
		limitPerMin = 30
	}
	embedRateMu.Lock()
	defer embedRateMu.Unlock()
	now := time.Now()
	cutoff := now.Add(-time.Minute)
	if len(embedRateBuckets) >= 256 {
		for k, list := range embedRateBuckets {
			active := false
			for _, ts := range list {
				if ts.After(cutoff) {
					active = true
					break
				}
			}
			if !active {
				delete(embedRateBuckets, k)
			}
		}
		for len(embedRateBuckets) >= maxEmbedRateBuckets {
			for k := range embedRateBuckets {
				delete(embedRateBuckets, k)
				if len(embedRateBuckets) < maxEmbedRateBuckets*3/4 {
					break
				}
			}
		}
	}
	prev := embedRateBuckets[key]
	kept := prev[:0]
	for _, ts := range prev {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= limitPerMin {
		embedRateBuckets[key] = kept
		return false
	}
	embedRateBuckets[key] = append(kept, now)
	return true
}

func maskEmbedToken(tok string) string {
	t := strings.TrimSpace(tok)
	if len(t) <= 10 {
		return "********"
	}
	return t[:6] + "****" + t[len(t)-4:]
}

func isOriginAllowed(origin string, allowed []string) bool {
	if len(allowed) == 0 {
		return true
	}
	normOrigin := strings.TrimRight(strings.ToLower(strings.TrimSpace(origin)), "/")
	for _, a := range allowed {
		entry := strings.TrimRight(strings.ToLower(strings.TrimSpace(a)), "/")
		if entry == "*" || entry == "" {
			return true
		}
		if normOrigin != "" && entry == normOrigin {
			return true
		}
	}
	// If no Origin header (e.g. direct server-to-server or same-origin curl), allow only when wildcard is present.
	return false
}

func (s *Server) handleListEmbedChannels(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT e.id, e.name, COALESCE(e.agent_id,''), COALESCE(a.name,''), e.publish_token,
		       e.allowed_origins, e.primary_color, e.page_title, e.welcome_message,
		       e.widget_position, e.rate_limit_per_min, e.enabled, e.total_sessions, e.total_messages, e.updated_at
		FROM embed_channels e
		LEFT JOIN agents a ON a.id = e.agent_id
		ORDER BY e.created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, aid, aname, tok, color, title, welcome, pos string
		var origins json.RawMessage
		var rlm, tsess, tmsg int
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &name, &aid, &aname, &tok, &origins, &color, &title, &welcome, &pos, &rlm, &enabled, &tsess, &tmsg, &ts) == nil {
			if !p.IsSuperAdmin() {
				if aid == "" {
					continue
				}
				if agExists, agAllowed := s.canAccessAgent(r.Context(), aid); agExists && !agAllowed {
					continue
				}
			}
			displayTok := tok
			if !p.IsDeptOrSuperAdmin() {
				displayTok = maskEmbedToken(tok)
			}
			items = append(items, map[string]any{
				"id": id, "name": name, "agent_id": aid, "agent_name": aname, "publish_token": displayTok,
				"allowed_origins": origins, "primary_color": color, "page_title": title,
				"welcome_message": welcome, "widget_position": pos, "rate_limit_per_min": rlm,
				"enabled": enabled, "total_sessions": tsess, "total_messages": tmsg, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateEmbedChannel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name            string   `json:"name"`
		AgentID         string   `json:"agent_id"`
		AllowedOrigins  []string `json:"allowed_origins"`
		PrimaryColor    string   `json:"primary_color"`
		PageTitle       string   `json:"page_title"`
		WelcomeMessage  string   `json:"welcome_message"`
		WidgetPosition  string   `json:"widget_position"`
		RateLimitPerMin int      `json:"rate_limit_per_min"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	if len(body.AllowedOrigins) == 0 {
		body.AllowedOrigins = []string{"*"}
	}
	if strings.TrimSpace(body.PrimaryColor) == "" {
		body.PrimaryColor = "#047857"
	}
	if body.PageTitle == "" {
		body.PageTitle = body.Name
	}
	if body.WelcomeMessage == "" {
		body.WelcomeMessage = "你好！请问有什么可以帮你？"
	}
	if body.WidgetPosition == "" {
		body.WidgetPosition = "bottom-right"
	}
	if body.RateLimitPerMin <= 0 {
		body.RateLimitPerMin = 30
	}
	origJSON, _ := json.Marshal(body.AllowedOrigins)
	id := "emb-" + uuid.NewString()[:8]
	tok := "em_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	var agentPtr any
	p := PrincipalFromContext(r.Context())
	aid := strings.TrimSpace(body.AgentID)
	if aid == "" && !p.IsSuperAdmin() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "部门管理员创建网页嵌入渠道必须绑定本部门可见的专属智能体 (agent_id)"})
		return
	}
	if aid != "" && s.store != nil {
		exists, allowed := s.canAccessAgent(r.Context(), aid)
		if !exists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指定的智能体不存在，请重新选择"})
			return
		}
		if !p.IsSuperAdmin() && !allowed {
			s.audit(r.Context(), r, "rbac_denied", "embed_channel", id, map[string]any{"agent_id": aid})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属智能体发布为网页嵌入渠道"})
			return
		}
		agentPtr = aid
	}

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO embed_channels (id, name, agent_id, publish_token, allowed_origins, primary_color, page_title, welcome_message, widget_position, rate_limit_per_min, enabled)
		VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,TRUE)
	`, id, body.Name, agentPtr, tok, string(origJSON), body.PrimaryColor, body.PageTitle, body.WelcomeMessage, body.WidgetPosition, body.RateLimitPerMin)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_embed_channel", "embed_channel", id, map[string]any{"name": body.Name, "agent_id": body.AgentID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "publish_token": tok})
}

func (s *Server) handleUpdateEmbedChannel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessEmbedChannel(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "embed_channel", id, map[string]any{"action": "update_embed_channel"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权修改其他部门或超管专属的网页嵌入渠道"})
		return
	}
	var body struct {
		Name            string   `json:"name"`
		AgentID         string   `json:"agent_id"`
		AllowedOrigins  []string `json:"allowed_origins"`
		PrimaryColor    string   `json:"primary_color"`
		PageTitle       string   `json:"page_title"`
		WelcomeMessage  string   `json:"welcome_message"`
		RateLimitPerMin *int     `json:"rate_limit_per_min"`
		Enabled         *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if aid := strings.TrimSpace(body.AgentID); aid != "" && s.store != nil {
		exists, allowed := s.canAccessAgent(r.Context(), aid)
		if !exists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "指定的智能体不存在，请重新选择"})
			return
		}
		if p := PrincipalFromContext(r.Context()); !p.IsSuperAdmin() && !allowed {
			s.audit(r.Context(), r, "rbac_denied", "embed_channel", id, map[string]any{"agent_id": aid})
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权将其他部门专属智能体绑定到网页嵌入渠道"})
			return
		}
	}
	var origPtr *string
	if body.AllowedOrigins != nil {
		b, _ := json.Marshal(body.AllowedOrigins)
		str := string(b)
		origPtr = &str
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE embed_channels
		SET name=COALESCE(NULLIF($2,''), name),
		    agent_id=COALESCE(NULLIF($3,''), agent_id),
		    allowed_origins=COALESCE($4::jsonb, allowed_origins),
		    primary_color=COALESCE(NULLIF($5,''), primary_color),
		    page_title=COALESCE(NULLIF($6,''), page_title),
		    welcome_message=COALESCE(NULLIF($7,''), welcome_message),
		    rate_limit_per_min=COALESCE($8, rate_limit_per_min),
		    enabled=COALESCE($9, enabled),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.AgentID, origPtr, body.PrimaryColor, body.PageTitle, body.WelcomeMessage, body.RateLimitPerMin, body.Enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleRotateEmbedToken(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessEmbedChannel(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "embed_channel", id, map[string]any{"action": "rotate_embed_token"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权轮换其他部门或超管专属嵌入渠道的令牌"})
		return
	}
	tok := "em_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE embed_channels SET publish_token=$2, updated_at=NOW() WHERE id=$1`, id, tok)
	s.audit(r.Context(), r, "rotate_embed_token", "embed_channel", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "publish_token": tok})
}

func (s *Server) handleDeleteEmbedChannel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if exists, allowed := s.canAccessEmbedChannel(r.Context(), id); exists && !allowed {
		s.audit(r.Context(), r, "rbac_denied", "embed_channel", id, map[string]any{"action": "delete_embed_channel"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无权删除其他部门或超管专属的网页嵌入渠道"})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM embed_channels WHERE id=$1`, id)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// Public Embed Config + Token-Gated Chat (WeKnora Embed Security Model: server locks Agent, ignores client overrides!)
func (s *Server) handleEmbedPublicConfig(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var name, aid, color, title, welcome, pos string
	var enabled bool
	var starters json.RawMessage
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT e.name, COALESCE(e.agent_id,''), e.primary_color, e.page_title, e.welcome_message,
		       e.widget_position, e.enabled, COALESCE(a.starter_prompts,'[]'::jsonb)
		FROM embed_channels e LEFT JOIN agents a ON a.id = e.agent_id WHERE e.id=$1
	`, id).Scan(&name, &aid, &color, &title, &welcome, &pos, &enabled, &starters)
	if err != nil || !enabled {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "嵌入渠道不存在或已关闭"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "primary_color": color, "page_title": title,
		"welcome_message": welcome, "widget_position": pos, "starter_prompts": starters,
	})
}

func (s *Server) handleEmbedPublicChat(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var agentID, publishTok string
	var originsRaw json.RawMessage
	var enabled bool
	var rateLimit int
	if err := s.store.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(agent_id,''), publish_token, COALESCE(allowed_origins,'["*"]'::jsonb), enabled, rate_limit_per_min
		FROM embed_channels WHERE id=$1
	`, id).Scan(&agentID, &publishTok, &originsRaw, &enabled, &rateLimit); err != nil || !enabled {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "嵌入渠道无效或已禁用"})
		return
	}
	var allowedOrigins []string
	_ = json.Unmarshal(originsRaw, &allowedOrigins)
	if !isOriginAllowed(r.Header.Get("Origin"), allowedOrigins) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前页面来源域名不在嵌入渠道白名单内"})
		return
	}
	authHdr := strings.TrimSpace(r.Header.Get("Authorization"))
	tok := strings.TrimPrefix(authHdr, "Embed ")
	tok = strings.TrimPrefix(tok, "Bearer ")
	if tok == "" || tok != publishTok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "嵌入凭证无效（需要 Authorization: Embed em_...）"})
		return
	}
	if !allowEmbedRate(id+":"+extractClientIP(r), rateLimit) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "请求过于频繁，已触发嵌入渠道限流"})
		return
	}
	var body struct {
		SessionID string `json:"session_id"`
		Prompt    string `json:"prompt"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Prompt) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "prompt is required"})
		return
	}
	if len([]rune(body.Prompt)) > 8000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "嵌入对话单次输入不能超过 8000 字"})
		return
	}
	expectedPrefix := "sess-emb-" + id + "-"
	isNew := false
	if strings.TrimSpace(body.SessionID) == "" {
		body.SessionID = expectedPrefix + uuid.NewString()[:8]
		isNew = true
	} else if !strings.HasPrefix(body.SessionID, expectedPrefix) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "无效的嵌入渠道会话标识"})
		return
	}

	if isNew {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE embed_channels SET total_sessions=total_sessions+1, total_messages=total_messages+1 WHERE id=$1`, id)
	} else {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE embed_channels SET total_messages=total_messages+1 WHERE id=$1`, id)
	}

	// Strictly bound to channel's locked Agent with a dedicated least-privilege anonymous principal
	// (NEVER user-admin / super_admin; cannot access private dept KBs, personal MCP creds, or admin memories).
	ch, err := s.registry.Agent.Run(r.Context(), core.RunRequest{
		SessionID: body.SessionID,
		AgentID:   agentID,
		UserID:    "embed-guest:" + id,
		Channel:   "embed:" + id,
		Prompt:    body.Prompt,
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	var answer string
	var toolCalls []string
	for ev := range ch {
		if ev.Type == core.EventToolCall {
			toolCalls = append(toolCalls, ev.Content)
		}
		if ev.Type == core.EventMessage {
			answer = ev.Content
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"session_id": body.SessionID,
		"answer":     answer,
		"tools":      toolCalls,
	})
}

func nonNilSlice(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func defaultJSONObj(raw json.RawMessage) string {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return "{}"
	}
	return s
}
