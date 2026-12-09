package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/google/uuid"
)

func (s *Server) handleListModels(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, name, provider_type, base_url, api_key_encrypted, model_id, is_default,
		       input_price_per_1m, output_price_per_1m, cached_input_price_per_1m,
		       allowed_dept_ids, enabled, updated_at
		FROM model_providers ORDER BY is_default DESC, created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, ptype, baseURL, encKey, modelID string
		var isDef, enabled bool
		var inP, outP, cacheP float64
		var depts []string
		var ts time.Time
		if rows.Scan(&id, &name, &ptype, &baseURL, &encKey, &modelID, &isDef, &inP, &outP, &cacheP, &depts, &enabled, &ts) == nil {
			dec, _ := s.vault.Decrypt(encKey)
			items = append(items, map[string]any{
				"id": id, "name": name, "provider_type": ptype, "base_url": baseURL,
				"has_api_key": dec != "", "masked_api_key": crypto.Mask(dec),
				"model_id": modelID, "is_default": isDef,
				"input_price_per_1m": inP, "output_price_per_1m": outP, "cached_input_price_per_1m": cacheP,
				"allowed_dept_ids": depts, "enabled": enabled, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateModel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name             string   `json:"name"`
		ProviderType     string   `json:"provider_type"`
		BaseURL          string   `json:"base_url"`
		APIKey           string   `json:"api_key"`
		ModelID          string   `json:"model_id"`
		IsDefault        bool     `json:"is_default"`
		InputPricePer1M  float64  `json:"input_price_per_1m"`
		OutputPricePer1M float64  `json:"output_price_per_1m"`
		CachedPricePer1M float64  `json:"cached_input_price_per_1m"`
		AllowedDeptIDs   []string `json:"allowed_dept_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.BaseURL == "" || body.ModelID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name, base_url and model_id are required"})
		return
	}
	enc, err := s.vault.Encrypt(body.APIKey)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	id := "model-" + uuid.NewString()[:8]
	if body.ProviderType == "" {
		body.ProviderType = "openai_compat"
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	if body.InputPricePer1M <= 0 {
		body.InputPricePer1M = 0.28
	}
	if body.OutputPricePer1M <= 0 {
		body.OutputPricePer1M = 0.42
	}
	if body.CachedPricePer1M <= 0 {
		body.CachedPricePer1M = body.InputPricePer1M * 0.1
	}
	if body.IsDefault {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE model_providers SET is_default=FALSE`)
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO model_providers (id, name, provider_type, base_url, api_key_encrypted, model_id, is_default, input_price_per_1m, output_price_per_1m, cached_input_price_per_1m, allowed_dept_ids)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
	`, id, body.Name, body.ProviderType, body.BaseURL, enc, body.ModelID, body.IsDefault, body.InputPricePer1M, body.OutputPricePer1M, body.CachedPricePer1M, body.AllowedDeptIDs)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_model", "model_provider", id, map[string]any{"name": body.Name, "model_id": body.ModelID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleUpdateModel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name             string   `json:"name"`
		BaseURL          string   `json:"base_url"`
		APIKey           string   `json:"api_key"`
		ModelID          string   `json:"model_id"`
		IsDefault        bool     `json:"is_default"`
		Enabled          bool     `json:"enabled"`
		InputPricePer1M  *float64 `json:"input_price_per_1m"`
		OutputPricePer1M *float64 `json:"output_price_per_1m"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.IsDefault {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE model_providers SET is_default=FALSE`)
	}
	if body.APIKey != "" {
		enc, _ := s.vault.Encrypt(body.APIKey)
		_, err := s.store.Pool.Exec(r.Context(), `
			UPDATE model_providers SET name=COALESCE(NULLIF($2,''),name), base_url=COALESCE(NULLIF($3,''),base_url),
			       api_key_encrypted=$4, model_id=COALESCE(NULLIF($5,''),model_id), is_default=$6, enabled=$7,
			       input_price_per_1m=COALESCE($8, input_price_per_1m), output_price_per_1m=COALESCE($9, output_price_per_1m), updated_at=NOW()
			WHERE id=$1
		`, id, body.Name, body.BaseURL, enc, body.ModelID, body.IsDefault, body.Enabled, body.InputPricePer1M, body.OutputPricePer1M)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	} else {
		_, err := s.store.Pool.Exec(r.Context(), `
			UPDATE model_providers SET name=COALESCE(NULLIF($2,''),name), base_url=COALESCE(NULLIF($3,''),base_url),
			       model_id=COALESCE(NULLIF($4,''),model_id), is_default=$5, enabled=$6,
			       input_price_per_1m=COALESCE($7, input_price_per_1m), output_price_per_1m=COALESCE($8, output_price_per_1m), updated_at=NOW()
			WHERE id=$1
		`, id, body.Name, body.BaseURL, body.ModelID, body.IsDefault, body.Enabled, body.InputPricePer1M, body.OutputPricePer1M)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	}
	s.audit(r.Context(), r, "update_model", "model_provider", id, map[string]any{"name": body.Name, "model_id": body.ModelID})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteModel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM model_providers WHERE id=$1`, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "delete_model", "model_provider", id, nil)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

func (s *Server) handleTestModel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var baseURL, encKey, modelID string
	if err := s.store.Pool.QueryRow(r.Context(),
		`SELECT base_url, api_key_encrypted, model_id FROM model_providers WHERE id=$1`, id).
		Scan(&baseURL, &encKey, &modelID); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "model not found"})
		return
	}
	apiKey, _ := s.vault.Decrypt(encKey)
	if apiKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "该模型尚未配置 API Key"})
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"model":      modelID,
		"max_tokens": 16,
		"messages":   []map[string]string{{"role": "user", "content": "ping"}},
	})
	url := strings.TrimRight(baseURL, "/") + "/chat/completions"
	req, _ := http.NewRequestWithContext(r.Context(), http.MethodPost, url, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	start := time.Now()
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	defer resp.Body.Close()
	latency := time.Since(start).Milliseconds()
	if resp.StatusCode >= 300 {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "status_code": resp.StatusCode, "latency_ms": latency, "error": fmt.Sprintf("HTTP %d", resp.StatusCode)})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "latency_ms": latency, "model": modelID})
}

func (s *Server) handleListDepartments(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `SELECT id, name, COALESCE(parent_id,''), external_refs, created_at FROM departments ORDER BY created_at ASC`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, pid string
		var ext json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &name, &pid, &ext, &ts) == nil {
			items = append(items, map[string]any{"id": id, "name": name, "parent_id": pid, "external_refs": ext, "created_at": ts})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateDepartment(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name     string `json:"name"`
		ParentID string `json:"parent_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	id := "dept-" + uuid.NewString()[:8]
	var pid *string
	if body.ParentID != "" {
		pid = &body.ParentID
	}
	_, err := s.store.Pool.Exec(r.Context(), `INSERT INTO departments (id, name, parent_id) VALUES ($1,$2,$3)`, id, body.Name, pid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_department", "department", id, map[string]any{"name": body.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name})
}

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT u.id, u.username, u.display_name, u.email, COALESCE(u.department_id,''), COALESCE(d.name,''),
		       u.role, u.status, u.monthly_budget_usd, u.used_budget_usd
		FROM users u
		LEFT JOIN departments d ON d.id = u.department_id
		ORDER BY u.created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, uname, dname, email, deptID, deptName, role, status string
		var budget, used float64
		if rows.Scan(&id, &uname, &dname, &email, &deptID, &deptName, &role, &status, &budget, &used) == nil {
			bindings := s.loadUserBindings(r, id)
			items = append(items, map[string]any{
				"id": id, "username": uname, "display_name": dname, "email": email,
				"department_id": deptID, "department_name": deptName, "role": role,
				"status": status, "monthly_budget_usd": budget, "used_budget_usd": used,
				"im_bindings": bindings,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) loadUserBindings(r *http.Request, userID string) []map[string]any {
	rows, err := s.store.Pool.Query(r.Context(), `SELECT id, platform, external_user_id, external_tenant_id FROM user_im_bindings WHERE user_id=$1`, userID)
	if err != nil {
		return []map[string]any{}
	}
	defer rows.Close()
	out := make([]map[string]any, 0)
	for rows.Next() {
		var id, plat, extUID, extTenant string
		if rows.Scan(&id, &plat, &extUID, &extTenant) == nil {
			out = append(out, map[string]any{"id": id, "platform": plat, "external_user_id": extUID, "external_tenant_id": extTenant})
		}
	}
	return out
}

func (s *Server) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username         string  `json:"username"`
		DisplayName      string  `json:"display_name"`
		Email            string  `json:"email"`
		DepartmentID     string  `json:"department_id"`
		Role             string  `json:"role"`
		MonthlyBudgetUSD float64 `json:"monthly_budget_usd"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Username == "" || body.DisplayName == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "username and display_name are required"})
		return
	}
	id := "user-" + uuid.NewString()[:8]
	if body.Role == "" {
		body.Role = "member"
	}
	if body.MonthlyBudgetUSD <= 0 {
		body.MonthlyBudgetUSD = 20.0
	}
	var dept *string
	if body.DepartmentID != "" {
		dept = &body.DepartmentID
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO users (id, username, display_name, email, department_id, role, monthly_budget_usd)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
	`, id, body.Username, body.DisplayName, body.Email, dept, body.Role, body.MonthlyBudgetUSD)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_user", "user", id, map[string]any{"username": body.Username, "role": body.Role})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "username": body.Username})
}

func (s *Server) handlePatchUser(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Status           *string  `json:"status"`
		MonthlyBudgetUSD *float64 `json:"monthly_budget_usd"`
		Role             *string  `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Status != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET status=$2, updated_at=NOW() WHERE id=$1`, id, *body.Status)
	}
	if body.MonthlyBudgetUSD != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET monthly_budget_usd=$2, updated_at=NOW() WHERE id=$1`, id, *body.MonthlyBudgetUSD)
	}
	if body.Role != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET role=$2, updated_at=NOW() WHERE id=$1`, id, *body.Role)
	}
	s.audit(r.Context(), r, "patch_user", "user", id, map[string]any{"status": body.Status, "budget": body.MonthlyBudgetUSD})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleCreateIMBinding(w http.ResponseWriter, r *http.Request) {
	userID := r.PathValue("id")
	var body struct {
		Platform         string `json:"platform"`
		ExternalUserID   string `json:"external_user_id"`
		ExternalTenantID string `json:"external_tenant_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Platform == "" || body.ExternalUserID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform and external_user_id are required"})
		return
	}
	bid := "bind-" + uuid.NewString()[:8]
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO user_im_bindings (id, user_id, platform, external_user_id, external_tenant_id)
		VALUES ($1,$2,$3,$4,$5)
	`, bid, userID, body.Platform, body.ExternalUserID, body.ExternalTenantID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "bind_im_account", "user", userID, map[string]any{"platform": body.Platform, "external_user_id": body.ExternalUserID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": bid, "platform": body.Platform})
}

func (s *Server) handleDeleteIMBinding(w http.ResponseWriter, r *http.Request) {
	bindID := r.PathValue("bindId")
	_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM user_im_bindings WHERE id=$1`, bindID)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": bindID})
}

func (s *Server) handleListChannels(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, platform, name, mode, app_id, encrypted_secret, COALESCE(default_agent_id,''), version_policy, pinned_version, enabled, status, updated_at
		FROM channel_configs ORDER BY platform ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, plat, name, mode, appID, enc, aid, vpol, pver, status string
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &plat, &name, &mode, &appID, &enc, &aid, &vpol, &pver, &enabled, &status, &ts) == nil {
			dec, _ := s.vault.Decrypt(enc)
			items = append(items, map[string]any{
				"id": id, "platform": plat, "name": name, "mode": mode,
				"app_id": appID, "has_secret": dec != "", "masked_secret": crypto.Mask(dec),
				"default_agent_id": aid, "version_policy": vpol, "pinned_version": pver,
				"enabled": enabled, "status": status, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleUpdateChannel(w http.ResponseWriter, r *http.Request) {
	plat := r.PathValue("platform")
	var body struct {
		AppID          string `json:"app_id"`
		AppSecret      string `json:"app_secret"`
		DefaultAgentID string `json:"default_agent_id"`
		VersionPolicy  string `json:"version_policy"`
		PinnedVersion  string `json:"pinned_version"`
		Enabled        bool   `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.VersionPolicy == "" {
		body.VersionPolicy = "follow_latest"
	}
	status := "configured"
	if body.Enabled && body.AppID != "" {
		status = "ready_for_ws"
	}
	var aid *string
	if body.DefaultAgentID != "" {
		aid = &body.DefaultAgentID
	}
	if body.AppSecret != "" {
		enc, _ := s.vault.Encrypt(body.AppSecret)
		_, _ = s.store.Pool.Exec(r.Context(), `
			UPDATE channel_configs SET app_id=$2, encrypted_secret=$3, default_agent_id=$4, version_policy=$5, pinned_version=$6, enabled=$7, status=$8, updated_at=NOW()
			WHERE platform=$1
		`, plat, body.AppID, enc, aid, body.VersionPolicy, body.PinnedVersion, body.Enabled, status)
	} else {
		_, _ = s.store.Pool.Exec(r.Context(), `
			UPDATE channel_configs SET app_id=$2, default_agent_id=$3, version_policy=$4, pinned_version=$5, enabled=$6, status=$7, updated_at=NOW()
			WHERE platform=$1
		`, plat, body.AppID, aid, body.VersionPolicy, body.PinnedVersion, body.Enabled, status)
	}
	s.audit(r.Context(), r, "update_channel", "channel", plat, map[string]any{"enabled": body.Enabled, "version_policy": body.VersionPolicy})
	writeJSON(w, http.StatusOK, map[string]any{"platform": plat, "status": status})
}

func (s *Server) handleListAutomations(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, name, COALESCE(agent_id,''), cron_expr, prompt, push_channels, enabled, last_status, created_at
		FROM automation_tasks ORDER BY created_at DESC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, name, aid, cron, prompt, status string
		var chans json.RawMessage
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &name, &aid, &cron, &prompt, &chans, &enabled, &status, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "name": name, "agent_id": aid, "cron_expr": cron, "prompt": prompt,
				"push_channels": chans, "enabled": enabled, "last_status": status, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateAutomation(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name         string   `json:"name"`
		AgentID      string   `json:"agent_id"`
		CronExpr     string   `json:"cron_expr"`
		Prompt       string   `json:"prompt"`
		PushChannels []string `json:"push_channels"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.Prompt == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name and prompt are required"})
		return
	}
	id := "auto-" + uuid.NewString()[:8]
	if body.CronExpr == "" {
		body.CronExpr = "0 9 * * 1-5"
	}
	if len(body.PushChannels) == 0 {
		body.PushChannels = []string{"web", "feishu"}
	}
	chJSON, _ := json.Marshal(body.PushChannels)
	var aid *string
	if body.AgentID != "" {
		aid = &body.AgentID
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO automation_tasks (id, name, agent_id, cron_expr, prompt, push_channels)
		VALUES ($1,$2,$3,$4,$5,$6::jsonb)
	`, id, body.Name, aid, body.CronExpr, body.Prompt, string(chJSON))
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

func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, actor_user_id, actor_name, channel, action, resource_type, resource_id, detail, ip_addr, created_at
		FROM audit_logs ORDER BY created_at DESC LIMIT 100
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, uid, name, ch, act, rtype, rid, ip string
		var detail json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &uid, &name, &ch, &act, &rtype, &rid, &detail, &ip, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "actor_user_id": uid, "actor_name": name, "channel": ch,
				"action": act, "resource_type": rtype, "resource_id": rid,
				"detail": detail, "ip_addr": ip, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
