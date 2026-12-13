package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== UNIFIED RESOURCE POLICY ENGINE APIs ====================
// Powers WorkBuddy-grade Restrict (限定) / Block (屏蔽) policies and real-time 权限查询 across Skills, Models, Connectors & Agents.

func (s *Server) handleListPolicies(w http.ResponseWriter, r *http.Request) {
	resType := strings.TrimSpace(r.URL.Query().Get("resource_type"))
	q := `
		SELECT id, resource_type, name, policy_type, target_resource_ids, scope_dept_ids, scope_user_ids, description, enabled, updated_at
		FROM resource_policies
	`
	var args []any
	if resType != "" {
		q += ` WHERE resource_type=$1`
		args = append(args, resType)
	}
	q += ` ORDER BY updated_at DESC`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, rtype, name, ptype, desc string
		var targets, depts, users []string
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &rtype, &name, &ptype, &targets, &depts, &users, &desc, &enabled, &ts) == nil {
			if targets == nil {
				targets = []string{}
			}
			if depts == nil {
				depts = []string{}
			}
			if users == nil {
				users = []string{}
			}
			items = append(items, map[string]any{
				"id": id, "resource_type": rtype, "name": name, "policy_type": ptype,
				"target_resource_ids": targets, "scope_dept_ids": depts, "scope_user_ids": users,
				"description": desc, "enabled": enabled, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreatePolicy(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ResourceType      string   `json:"resource_type"`
		Name              string   `json:"name"`
		PolicyType        string   `json:"policy_type"`
		TargetResourceIDs []string `json:"target_resource_ids"`
		ScopeDeptIDs      []string `json:"scope_dept_ids"`
		ScopeUserIDs      []string `json:"scope_user_ids"`
		Description       string   `json:"description"`
		Enabled           *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.ResourceType == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name and resource_type are required"})
		return
	}
	if body.PolicyType != "restrict" && body.PolicyType != "block" {
		body.PolicyType = "restrict"
	}
	if len(body.TargetResourceIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少选择一个目标资源"})
		return
	}
	if len(body.ScopeDeptIDs) == 0 && len(body.ScopeUserIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少选择一个生效部门或成员"})
		return
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	if body.ScopeDeptIDs == nil {
		body.ScopeDeptIDs = []string{}
	}
	if body.ScopeUserIDs == nil {
		body.ScopeUserIDs = []string{}
	}
	id := "pol-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO resource_policies (id, resource_type, name, policy_type, target_resource_ids, scope_dept_ids, scope_user_ids, description, enabled)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
	`, id, body.ResourceType, body.Name, body.PolicyType, body.TargetResourceIDs, body.ScopeDeptIDs, body.ScopeUserIDs, body.Description, enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_policy", "resource_policy", id, map[string]any{
		"resource_type": body.ResourceType, "policy_type": body.PolicyType, "name": body.Name,
	})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdatePolicy(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name              string   `json:"name"`
		PolicyType        string   `json:"policy_type"`
		TargetResourceIDs []string `json:"target_resource_ids"`
		ScopeDeptIDs      []string `json:"scope_dept_ids"`
		ScopeUserIDs      []string `json:"scope_user_ids"`
		Description       string   `json:"description"`
		Enabled           *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE resource_policies
		SET name=COALESCE(NULLIF($2,''), name),
		    policy_type=COALESCE(NULLIF($3,''), policy_type),
		    target_resource_ids=COALESCE($4, target_resource_ids),
		    scope_dept_ids=COALESCE($5, scope_dept_ids),
		    scope_user_ids=COALESCE($6, scope_user_ids),
		    description=$7,
		    enabled=COALESCE($8, enabled),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.PolicyType, body.TargetResourceIDs, body.ScopeDeptIDs, body.ScopeUserIDs, body.Description, body.Enabled)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_policy", "resource_policy", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeletePolicy(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM resource_policies WHERE id=$1`, id)
	s.audit(r.Context(), r, "delete_policy", "resource_policy", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) loadUserPrincipal(ctx context.Context, userID string) (gov.UserPrincipal, string, string) {
	var uid, name, deptID string
	err := s.store.Pool.QueryRow(ctx, `SELECT id, display_name, COALESCE(department_id,'dept-root') FROM users WHERE id=$1`, userID).
		Scan(&uid, &name, &deptID)
	if err != nil {
		return gov.UserPrincipal{UserID: userID, DepartmentID: "dept-root", DeptChain: []string{"dept-root"}}, userID, "dept-root"
	}
	chain := []string{deptID}
	if deptID != "dept-root" {
		chain = append(chain, "dept-root")
	}
	return gov.UserPrincipal{UserID: uid, DepartmentID: deptID, DeptChain: chain}, name, deptID
}

func (s *Server) loadPoliciesByType(ctx context.Context, resType string) []gov.PolicyItem {
	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, resource_type, name, policy_type, target_resource_ids, scope_dept_ids, scope_user_ids, enabled
		FROM resource_policies WHERE resource_type=$1 AND enabled=TRUE
	`, resType)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := make([]gov.PolicyItem, 0)
	for rows.Next() {
		var p gov.PolicyItem
		if rows.Scan(&p.ID, &p.ResourceType, &p.Name, &p.PolicyType, &p.TargetResourceIDs, &p.ScopeDeptIDs, &p.ScopeUserIDs, &p.Enabled) == nil {
			out = append(out, p)
		}
	}
	return out
}

// handleEvaluatePolicies powers WorkBuddy's real-time「权限查询」diagnostic drawer for any employee.
func (s *Server) handleEvaluatePolicies(w http.ResponseWriter, r *http.Request) {
	resType := strings.TrimSpace(r.URL.Query().Get("resource_type"))
	userID := strings.TrimSpace(r.URL.Query().Get("user_id"))
	if resType == "" {
		resType = "skill"
	}
	if userID == "" {
		userID = "user-admin"
	}

	principal, userName, deptID := s.loadUserPrincipal(r.Context(), userID)
	policies := s.loadPoliciesByType(r.Context(), resType)
	resources := make([]gov.ResourceDescriptor, 0)

	switch resType {
	case "skill":
		rows, err := s.store.Pool.Query(r.Context(), `
			SELECT s.id, s.name, s.enabled, s.allowed_dept_ids, COALESCE(s.allowed_user_ids, '{}'),
			       COALESCE(c.allowed_dept_ids, '{}'), COALESCE(c.allowed_user_ids, '{}'),
			       (s.scan_status = 'blocked' AND COALESCE(s.scan_override_by,'') = '') AS scan_blocked
			FROM skills s
			LEFT JOIN skill_categories c ON c.id = s.category_id
			ORDER BY s.created_at ASC
		`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var d gov.ResourceDescriptor
				if rows.Scan(&d.ID, &d.Name, &d.Enabled, &d.AllowedDeptIDs, &d.AllowedUserIDs, &d.CategoryAllowedDeptIDs, &d.CategoryAllowedUserIDs, &d.ScanBlocked) == nil {
					resources = append(resources, d)
				}
			}
		}
	case "model":
		rows, err := s.store.Pool.Query(r.Context(), `
			SELECT id, name, enabled, allowed_dept_ids FROM model_providers ORDER BY sort_order ASC, created_at ASC
		`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var d gov.ResourceDescriptor
				if rows.Scan(&d.ID, &d.Name, &d.Enabled, &d.AllowedDeptIDs) == nil {
					resources = append(resources, d)
				}
			}
		}
	case "connector":
		rows, err := s.store.Pool.Query(r.Context(), `
			SELECT id, name, enabled, allowed_dept_ids, COALESCE(allowed_user_ids, '{}')
			FROM connectors ORDER BY created_at ASC
		`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var d gov.ResourceDescriptor
				if rows.Scan(&d.ID, &d.Name, &d.Enabled, &d.AllowedDeptIDs, &d.AllowedUserIDs) == nil {
					resources = append(resources, d)
				}
			}
		}
	}

	verdicts := gov.EvaluateResourceAccess(principal, resources, policies)
	allowedCnt := 0
	for _, v := range verdicts {
		if v.Allowed {
			allowedCnt++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"resource_type": resType,
		"user_id":       userID,
		"user_name":     userName,
		"department_id": deptID,
		"allowed_count": allowedCnt,
		"total_count":   len(verdicts),
		"items":         verdicts,
	})
}

// ==================== SECURITY CENTER GLOBAL SETTINGS APIs ====================

func (s *Server) handleGetSecuritySettings(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	err := s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&raw)
	if err != nil || len(raw) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"block_high_risk_skill_install":     true,
			"default_permission_mode":           "default_safe",
			"sandbox_file_backup":               true,
			"sensitive_data_redaction":          false,
			"new_builtin_skill_default_enabled": true,
			"new_builtin_model_default_enabled": true,
			"mcp_hub_url":                       "https://mcp.corpdock.local/catalog",
			"featured_skills_enabled":           true,
			"featured_skills_limit":             8,
			"memory_enabled":                    true,
			"memory_write_mode":                 "explicit_only",
		})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (s *Server) handleUpdateSecuritySettings(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	// Merge with existing JSON so partial updates from Skills/Models/Connectors/Memory tabs don't clobber sibling keys!
	merged := map[string]any{}
	var raw json.RawMessage
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&raw); err == nil {
		_ = json.Unmarshal(raw, &merged)
	}
	for k, v := range body {
		merged[k] = v
	}
	b, _ := json.Marshal(merged)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('security_center', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if rawTerms, ok := merged["custom_dlp_terms"]; ok {
		gov.SetCustomDLPTerms(extractStringSlice(rawTerms))
	}
	s.audit(r.Context(), r, "update_security_center", "system_settings", "security_center", body)
	writeJSON(w, http.StatusOK, merged)
}

func (s *Server) syncCustomDLPTermsFromDB(ctx context.Context) {
	if s.store == nil || s.store.Pool == nil {
		return
	}
	var raw json.RawMessage
	if err := s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='security_center'`).Scan(&raw); err != nil {
		return
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) == nil {
		if rawTerms, ok := m["custom_dlp_terms"]; ok {
			gov.SetCustomDLPTerms(extractStringSlice(rawTerms))
		}
	}
}

func extractStringSlice(v any) []string {
	arr, ok := v.([]any)
	if !ok {
		if ss, ok2 := v.([]string); ok2 {
			return ss
		}
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, it := range arr {
		if s, ok := it.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

// handleSecuritySelfTest lets super_admins dry-run DLP PII/secret redaction and dual-layer SSRF URL guards live.
func (s *Server) handleSecuritySelfTest(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Text        string   `json:"text"`
		URL         string   `json:"url"`
		CustomTerms []string `json:"custom_terms"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	resp := map[string]any{}
	if strings.TrimSpace(body.Text) != "" {
		redacted, hits, breakdown := gov.RedactSensitiveTextWithTerms(body.Text, body.CustomTerms)
		resp["dlp"] = map[string]any{
			"redacted":  redacted,
			"hits":      hits,
			"breakdown": breakdown,
		}
	}
	if u := strings.TrimSpace(body.URL); u != "" {
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		extErr := security.ValidateExternalURL(ctx, u, false)
		svcErr := security.ValidateServiceEndpointURL(u)
		extMsg, svcMsg := "允许放行（合法公网地址）", "允许放行（合法服务/内网插件端点）"
		if extErr != nil {
			extMsg = extErr.Error()
		}
		if svcErr != nil {
			svcMsg = svcErr.Error()
		}
		resp["ssrf"] = map[string]any{
			"url":                      u,
			"external_crawl_allowed":   extErr == nil,
			"external_crawl_message":   extMsg,
			"service_endpoint_allowed": svcErr == nil,
			"service_endpoint_message": svcMsg,
		}
	}
	writeJSON(w, http.StatusOK, resp)
}
