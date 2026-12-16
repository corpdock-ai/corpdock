package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// modelProbeHTTPClient is shared across model connectivity probes/tests to reuse TLS sockets.
var modelProbeHTTPClient = &http.Client{Timeout: 20 * time.Second}

func (s *Server) handleListModels(w http.ResponseWriter, r *http.Request) {
	mType := strings.TrimSpace(r.URL.Query().Get("model_type"))
	q := `
		SELECT id, name, provider_type, COALESCE(model_type,'chat'), COALESCE(source,'custom'),
		       base_url, api_key_encrypted, model_id, COALESCE(dimensions,1024), is_default,
		       COALESCE(description,''), COALESCE(capabilities,'{}'::jsonb),
		       input_price_per_1m, output_price_per_1m, cached_input_price_per_1m,
		       allowed_dept_ids, COALESCE(visible_channels, ARRAY['web','feishu','dingtalk','wecom']),
		       COALESCE(sort_order,100), enabled, COALESCE(failover_config,'{}'::jsonb), updated_at
		FROM model_providers
		ORDER BY sort_order ASC, is_default DESC, created_at ASC
	`

	rows, err := s.store.Pool.Query(r.Context(), q)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type scannedModel struct {
		id, name, ptype, modelType, source, baseURL, decKey, modelID, desc string
		dims, sortOrder                                                    int
		isDef, enabled                                                     bool
		caps                                                               json.RawMessage
		fc                                                                 drivers.FailoverConfig
		inP, outP, cacheP                                                  float64
		depts, channels                                                    []string
		ts                                                                 time.Time
	}
	allScanned := make([]scannedModel, 0)
	byID := make(map[string]modelSummaryBrief)
	for rows.Next() {
		var m scannedModel
		var encKey string
		var fcRaw []byte
		if rows.Scan(&m.id, &m.name, &m.ptype, &m.modelType, &m.source, &m.baseURL, &encKey, &m.modelID, &m.dims, &m.isDef, &m.desc, &m.caps, &m.inP, &m.outP, &m.cacheP, &m.depts, &m.channels, &m.sortOrder, &m.enabled, &fcRaw, &m.ts) == nil {
			m.decKey, _ = s.vault.Decrypt(encKey)
			m.fc = drivers.ParseFailoverConfig(fcRaw)
			byID[m.id] = modelSummaryBrief{
				ID: m.id, Name: m.name, BaseURL: m.baseURL, ModelID: m.modelID, Enabled: m.enabled, HasKey: m.decKey != "",
			}
			allScanned = append(allScanned, m)
		}
	}

	items := make([]map[string]any, 0, len(allScanned))
	for _, m := range allScanned {
		if mType != "" && m.modelType != mType {
			continue
		}
		items = append(items, map[string]any{
			"id": m.id, "name": m.name, "provider_type": m.ptype, "model_type": m.modelType, "source": m.source,
			"base_url": m.baseURL, "has_api_key": m.decKey != "", "masked_api_key": crypto.Mask(m.decKey),
			"model_id": m.modelID, "dimensions": m.dims, "is_default": m.isDef, "description": m.desc,
			"capabilities": m.caps, "input_price_per_1m": m.inP, "output_price_per_1m": m.outP,
			"cached_input_price_per_1m": m.cacheP, "allowed_dept_ids": m.depts,
			"visible_channels": m.channels, "sort_order": m.sortOrder, "enabled": m.enabled,
			"failover_config":  s.presentFailoverConfigForAPI(m.fc, byID),
			"failover_runtime": buildFailoverRuntimeSnapshot(m.id, m.name, m.baseURL, m.modelID, m.fc, byID),
			"updated_at":       m.ts,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateModel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name             string               `json:"name"`
		ProviderType     string               `json:"provider_type"`
		ModelType        string               `json:"model_type"` // chat | embedding | rerank | vlm
		Source           string               `json:"source"`
		BaseURL          string               `json:"base_url"`
		APIKey           string               `json:"api_key"`
		ModelID          string               `json:"model_id"`
		Dimensions       int                  `json:"dimensions"`
		Description      string               `json:"description"`
		Capabilities     json.RawMessage      `json:"capabilities"`
		IsDefault        bool                 `json:"is_default"`
		InputPricePer1M  *float64             `json:"input_price_per_1m"`
		OutputPricePer1M *float64             `json:"output_price_per_1m"`
		CachedPricePer1M *float64             `json:"cached_input_price_per_1m"`
		AllowedDeptIDs   []string             `json:"allowed_dept_ids"`
		VisibleChannels  []string             `json:"visible_channels"`
		FailoverConfig   *failoverConfigInput `json:"failover_config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Name == "" || body.BaseURL == "" || body.ModelID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name, base_url and model_id are required"})
		return
	}
	if err := security.ValidateServiceEndpointURL(body.BaseURL); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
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
	if body.ModelType == "" {
		body.ModelType = "chat"
	}
	if body.Source == "" {
		body.Source = "custom"
	}
	if body.Dimensions <= 0 && body.ModelType == "embedding" {
		body.Dimensions = 1024
	}
	if len(body.AllowedDeptIDs) == 0 {
		body.AllowedDeptIDs = []string{"dept-root"}
	}
	if len(body.VisibleChannels) == 0 {
		body.VisibleChannels = []string{"web", "feishu", "dingtalk", "wecom"}
	}
	caps := string(body.Capabilities)
	if strings.TrimSpace(caps) == "" {
		caps = `{"supports_vision":false,"supports_thinking":false,"max_context_tokens":128000,"max_output_tokens":8192}`
	}
	inPrice := 0.28
	if body.InputPricePer1M != nil && *body.InputPricePer1M >= 0 {
		inPrice = *body.InputPricePer1M
	}
	outPrice := 0.42
	if body.OutputPricePer1M != nil && *body.OutputPricePer1M >= 0 {
		outPrice = *body.OutputPricePer1M
	}
	cachedPrice := inPrice * 0.1
	if body.CachedPricePer1M != nil && *body.CachedPricePer1M >= 0 {
		cachedPrice = *body.CachedPricePer1M
	}
	fcJSON := "{}"
	if body.FailoverConfig != nil {
		var fcErr error
		fcJSON, fcErr = s.sanitizeAndEncryptFailoverConfig(r.Context(), nil, id, body.FailoverConfig)
		if fcErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fcErr.Error()})
			return
		}
	}
	if body.IsDefault {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE model_providers SET is_default=FALSE WHERE model_type=$1`, body.ModelType)
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO model_providers (id, name, provider_type, model_type, source, base_url, api_key_encrypted, model_id, dimensions, is_default, description, capabilities, input_price_per_1m, output_price_per_1m, cached_input_price_per_1m, allowed_dept_ids, visible_channels, failover_config)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18::jsonb)
	`, id, body.Name, body.ProviderType, body.ModelType, body.Source, body.BaseURL, enc, body.ModelID, body.Dimensions, body.IsDefault, body.Description, caps, inPrice, outPrice, cachedPrice, body.AllowedDeptIDs, body.VisibleChannels, fcJSON)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_model", "model_provider", id, map[string]any{"name": body.Name, "model_type": body.ModelType, "model_id": body.ModelID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": body.Name, "model_type": body.ModelType})
}

func (s *Server) handleUpdateModel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		Name             string               `json:"name"`
		ModelType        string               `json:"model_type"`
		BaseURL          string               `json:"base_url"`
		APIKey           string               `json:"api_key"`
		ModelID          string               `json:"model_id"`
		Dimensions       *int                 `json:"dimensions"`
		Description      *string              `json:"description"`
		Capabilities     json.RawMessage      `json:"capabilities"`
		AllowedDeptIDs   []string             `json:"allowed_dept_ids"`
		VisibleChannels  []string             `json:"visible_channels"`
		SortOrder        *int                 `json:"sort_order"`
		IsDefault        *bool                `json:"is_default"`
		Enabled          *bool                `json:"enabled"`
		InputPricePer1M  *float64             `json:"input_price_per_1m"`
		OutputPricePer1M *float64             `json:"output_price_per_1m"`
		FailoverConfig   *failoverConfigInput `json:"failover_config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.BaseURL != "" {
		if err := security.ValidateServiceEndpointURL(body.BaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if body.IsDefault != nil && *body.IsDefault {
		mType := body.ModelType
		if mType == "" {
			_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(model_type,'chat') FROM model_providers WHERE id=$1`, id).Scan(&mType)
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE model_providers SET is_default=FALSE WHERE model_type=$1`, mType)
	}
	var capsPtr *string
	if len(body.Capabilities) > 0 {
		str := string(body.Capabilities)
		capsPtr = &str
	}
	var encPtr *string
	if body.APIKey != "" {
		enc, _ := s.vault.Encrypt(body.APIKey)
		encPtr = &enc
	}
	var fcPtr *string
	if body.FailoverConfig != nil {
		var existingFC []byte
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(failover_config,'{}'::jsonb) FROM model_providers WHERE id=$1`, id).Scan(&existingFC)
		fcStr, fcErr := s.sanitizeAndEncryptFailoverConfig(r.Context(), existingFC, id, body.FailoverConfig)
		if fcErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fcErr.Error()})
			return
		}
		fcPtr = &fcStr
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE model_providers
		SET name=COALESCE(NULLIF($2,''), name),
		    model_type=COALESCE(NULLIF($3,''), model_type),
		    base_url=COALESCE(NULLIF($4,''), base_url),
		    api_key_encrypted=COALESCE($5, api_key_encrypted),
		    model_id=COALESCE(NULLIF($6,''), model_id),
		    dimensions=COALESCE($7, dimensions),
		    description=COALESCE($8, description),
		    capabilities=COALESCE($9::jsonb, capabilities),
		    allowed_dept_ids=COALESCE($10, allowed_dept_ids),
		    visible_channels=COALESCE($11, visible_channels),
		    sort_order=COALESCE($12, sort_order),
		    is_default=COALESCE($13, is_default),
		    enabled=COALESCE($14, enabled),
		    input_price_per_1m=COALESCE($15, input_price_per_1m),
		    output_price_per_1m=COALESCE($16, output_price_per_1m),
		    failover_config=COALESCE($17::jsonb, failover_config),
		    updated_at=NOW()
		WHERE id=$1
	`, id, body.Name, body.ModelType, body.BaseURL, encPtr, body.ModelID, body.Dimensions, body.Description, capsPtr, body.AllowedDeptIDs, body.VisibleChannels, body.SortOrder, body.IsDefault, body.Enabled, body.InputPricePer1M, body.OutputPricePer1M, fcPtr)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if fcPtr != nil {
		drivers.GlobalModelCircuitBreaker.ResetProvider(id)
	}
	s.audit(r.Context(), r, "update_model", "model_provider", id, map[string]any{"name": body.Name, "model_id": body.ModelID})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleReorderModels(w http.ResponseWriter, r *http.Request) {
	var body struct {
		OrderedIDs []string `json:"ordered_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.OrderedIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ordered_ids required"})
		return
	}
	for idx, mid := range body.OrderedIDs {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE model_providers SET sort_order=$2, updated_at=NOW() WHERE id=$1`, mid, (idx+1)*10)
	}
	s.audit(r.Context(), r, "reorder_models", "model_provider", "batch", map[string]any{"count": len(body.OrderedIDs)})
	writeJSON(w, http.StatusOK, map[string]any{"status": "reordered", "count": len(body.OrderedIDs)})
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

func isKeylessLocalModelURL(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return false
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	port := strings.TrimSpace(u.Port())
	return host == "localhost" || host == "127.0.0.1" || host == "host.docker.internal" ||
		host == "ollama" || strings.HasSuffix(host, ".ollama") || port == "11434"
}

func probeModelEndpoint(ctx context.Context, baseURL, apiKey, modelID, modelType string) map[string]any {
	baseURL = strings.TrimSpace(baseURL)
	modelID = strings.TrimSpace(modelID)
	modelType = strings.TrimSpace(modelType)
	if modelType == "" {
		modelType = "chat"
	}
	if baseURL == "" || modelID == "" {
		return map[string]any{"ok": false, "error": "Base URL 与 Model ID 不能为空"}
	}
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return map[string]any{"ok": false, "error": err.Error(), "ssrf_blocked": true}
	}
	if strings.TrimSpace(apiKey) == "" && !isKeylessLocalModelURL(baseURL) {
		return map[string]any{"ok": false, "error": "该远程模型尚未配置 API Key（本地 Ollama 可免填 Key）"}
	}

	var payload []byte
	var endpoint string
	switch modelType {
	case "embedding":
		embPayload := map[string]any{"model": modelID, "input": []string{"hello corpdock"}}
		if strings.Contains(strings.ToLower(modelID), "text-embedding-3") {
			embPayload["dimensions"] = 1024
		}
		payload, _ = json.Marshal(embPayload)
		endpoint = strings.TrimRight(baseURL, "/") + "/embeddings"
	case "rerank":
		payload, _ = json.Marshal(map[string]any{"model": modelID, "query": "差旅住宿标准", "documents": []string{"一线城市550元/晚", "WiFi密码找IT"}, "top_n": 2})
		endpoint = strings.TrimRight(baseURL, "/")
		if !strings.HasSuffix(endpoint, "/rerank") {
			endpoint += "/rerank"
		}
	case "audio", "image":
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(baseURL, "/")+"/models", nil)
		if reqErr != nil {
			return map[string]any{"ok": false, "error": "invalid endpoint url: " + reqErr.Error()}
		}
		if strings.TrimSpace(apiKey) != "" {
			req.Header.Set("Authorization", "Bearer "+apiKey)
		}
		start := time.Now()
		resp, err := modelProbeHTTPClient.Do(req)
		if err != nil {
			return map[string]any{"ok": false, "error": err.Error()}
		}
		defer resp.Body.Close()
		latency := time.Since(start).Milliseconds()
		if resp.StatusCode >= 300 {
			return map[string]any{"ok": false, "status_code": resp.StatusCode, "latency_ms": latency, "error": fmt.Sprintf("HTTP %d", resp.StatusCode)}
		}
		return map[string]any{"ok": true, "latency_ms": latency, "model": modelID, "model_type": modelType}
	case "vlm":
		tinyPNG := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
		payload, _ = json.Marshal(map[string]any{
			"model":      modelID,
			"max_tokens": 32,
			"messages": []map[string]any{{
				"role": "user",
				"content": []map[string]any{
					{"type": "text", "text": "Reply OK"},
					{"type": "image_url", "image_url": map[string]string{"url": tinyPNG}},
				},
			}},
		})
		endpoint = strings.TrimRight(baseURL, "/") + "/chat/completions"
	default:
		payload, _ = json.Marshal(map[string]any{"model": modelID, "max_tokens": 32, "messages": []map[string]string{{"role": "user", "content": "ping"}}})
		endpoint = strings.TrimRight(baseURL, "/") + "/chat/completions"
	}

	client := modelProbeHTTPClient
	var lastStatus int
	var lastErr string
	var latency int64
	for attempt := 1; attempt <= 2; attempt++ {
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if reqErr != nil {
			return map[string]any{"ok": false, "error": "invalid endpoint url: " + reqErr.Error()}
		}
		req.Header.Set("Content-Type", "application/json")
		if strings.TrimSpace(apiKey) != "" {
			req.Header.Set("Authorization", "Bearer "+apiKey)
		}
		start := time.Now()
		resp, err := client.Do(req)
		latency = time.Since(start).Milliseconds()
		if err != nil {
			lastErr = err.Error()
			if attempt == 1 && ctx.Err() == nil {
				select {
				case <-time.After(400 * time.Millisecond):
					continue
				case <-ctx.Done():
					return map[string]any{"ok": false, "error": ctx.Err().Error()}
				}
			}
			return map[string]any{"ok": false, "error": lastErr}
		}
		lastStatus = resp.StatusCode
		if resp.StatusCode < 300 {
			resp.Body.Close()
			return map[string]any{"ok": true, "latency_ms": latency, "model": modelID, "model_type": modelType, "attempts": attempt}
		}
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		resp.Body.Close()
		lastErr = fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(errBody)))
		if resp.StatusCode >= 500 && attempt == 1 && ctx.Err() == nil {
			select {
			case <-time.After(400 * time.Millisecond):
				continue
			case <-ctx.Done():
				return map[string]any{"ok": false, "error": ctx.Err().Error()}
			}
		}
		break
	}
	return map[string]any{"ok": false, "status_code": lastStatus, "latency_ms": latency, "error": lastErr}
}

func (s *Server) handleProbeModel(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ModelProviderID string `json:"model_provider_id"`
		ChannelID       string `json:"channel_id"`
		RefModelID      string `json:"ref_model_id"`
		BaseURL         string `json:"base_url"`
		APIKey          string `json:"api_key"`
		ModelID         string `json:"model_id"`
		ModelType       string `json:"model_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	baseURL := strings.TrimSpace(body.BaseURL)
	apiKey := strings.TrimSpace(body.APIKey)
	modelID := strings.TrimSpace(body.ModelID)
	modelType := strings.TrimSpace(body.ModelType)

	// Support 1-click probing of a referenced pool model (mode="model_ref")
	if strings.TrimSpace(body.RefModelID) != "" && s.store != nil && s.vault != nil {
		var rBase, rEnc, rMid, rType string
		if err := s.store.Pool.QueryRow(r.Context(), `SELECT base_url, COALESCE(api_key_encrypted,''), model_id, COALESCE(model_type,'chat') FROM model_providers WHERE id=$1`, strings.TrimSpace(body.RefModelID)).Scan(&rBase, &rEnc, &rMid, &rType); err == nil {
			baseURL = rBase
			modelID = rMid
			if modelType == "" {
				modelType = rType
			}
			if rEnc != "" {
				apiKey, _ = s.vault.Decrypt(rEnc)
			}
		}
	} else if apiKey == "" && strings.TrimSpace(body.ModelProviderID) != "" && s.store != nil && s.vault != nil {
		if chID := strings.TrimSpace(body.ChannelID); chID != "" {
			// Decrypt stored encrypted key for a saved inline backup channel
			var fcRaw []byte
			if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(failover_config,'{}'::jsonb) FROM model_providers WHERE id=$1`, strings.TrimSpace(body.ModelProviderID)).Scan(&fcRaw); err == nil {
				fc := drivers.ParseFailoverConfig(fcRaw)
				for _, ch := range fc.Channels {
					if ch.ID == chID && ch.APIKeyEncrypted != "" {
						apiKey, _ = s.vault.Decrypt(ch.APIKeyEncrypted)
						break
					}
				}
			}
		} else {
			var encKey string
			if err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(api_key_encrypted,'') FROM model_providers WHERE id=$1`, strings.TrimSpace(body.ModelProviderID)).Scan(&encKey); err == nil && encKey != "" {
				apiKey, _ = s.vault.Decrypt(encKey)
			}
		}
	}
	res := probeModelEndpoint(r.Context(), baseURL, apiKey, modelID, modelType)
	if blocked, _ := res["ssrf_blocked"].(bool); blocked {
		writeJSON(w, http.StatusBadRequest, res)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleTestModel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var baseURL, encKey, modelID, modelType string
	if err := s.store.Pool.QueryRow(r.Context(),
		`SELECT base_url, api_key_encrypted, model_id, COALESCE(model_type,'chat') FROM model_providers WHERE id=$1`, id).
		Scan(&baseURL, &encKey, &modelID, &modelType); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "model not found"})
		return
	}
	apiKey, _ := s.vault.Decrypt(encKey)
	res := probeModelEndpoint(r.Context(), baseURL, apiKey, modelID, modelType)
	writeJSON(w, http.StatusOK, res)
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
		       u.role, u.status, u.monthly_budget_usd, u.used_budget_usd, (COALESCE(u.password_hash,'') <> ''),
		       COALESCE(u.token_version, 1)
		FROM users u
		LEFT JOIN departments d ON d.id = u.department_id
		ORDER BY u.created_at ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	p := PrincipalFromContext(r.Context())
	isAdmin := p.IsDeptOrSuperAdmin()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, uname, dname, email, deptID, deptName, role, status string
		var budget, used float64
		var hasPassword bool
		var tokenVersion int
		if rows.Scan(&id, &uname, &dname, &email, &deptID, &deptName, &role, &status, &budget, &used, &hasPassword, &tokenVersion) == nil {
			canSeePrivate := isAdmin || id == p.UserID
			row := map[string]any{
				"id": id, "username": uname, "display_name": dname,
				"department_id": deptID, "department_name": deptName, "role": role,
				"status": status,
			}
			if canSeePrivate {
				row["email"] = email
				row["monthly_budget_usd"] = budget
				row["used_budget_usd"] = used
				row["has_password"] = hasPassword
				row["token_version"] = tokenVersion
				row["im_bindings"] = s.loadUserBindings(r, id)
			} else {
				row["im_bindings"] = []map[string]any{}
			}
			items = append(items, row)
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
		Password         string  `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Username) == "" || strings.TrimSpace(body.DisplayName) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "username and display_name are required"})
		return
	}
	username := strings.TrimSpace(body.Username)
	displayName := strings.TrimSpace(body.DisplayName)
	role := normalizeEnterpriseRole(body.Role)
	if body.MonthlyBudgetUSD <= 0 {
		body.MonthlyBudgetUSD = 30.0
	}
	rawPassword := strings.TrimSpace(body.Password)
	if rawPassword == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请为新员工设置初始登录密码（8-32 位，需同时包含字母和数字）"})
		return
	}
	pwHash, hErr := crypto.HashPassword(rawPassword)
	if hErr != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": hErr.Error()})
		return
	}
	id := "user-" + uuid.NewString()[:8]
	deptID := strings.TrimSpace(body.DepartmentID)
	if deptID == "" {
		deptID = "dept-root"
	}
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO users (id, username, display_name, email, department_id, role, monthly_budget_usd, password_hash, must_change_password, password_updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,NOW())
	`, id, username, displayName, strings.TrimSpace(body.Email), deptID, role, body.MonthlyBudgetUSD, pwHash)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate") || strings.Contains(err.Error(), "23505") {
			writeJSON(w, http.StatusConflict, map[string]string{"error": fmt.Sprintf("用户名 %q 已存在", username)})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "create_user", "user", id, map[string]any{"username": username, "role": role, "department_id": deptID})
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "username": username, "role": role})
}

func (s *Server) handlePatchUser(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		DisplayName      *string  `json:"display_name"`
		Email            *string  `json:"email"`
		DepartmentID     *string  `json:"department_id"`
		Status           *string  `json:"status"`
		MonthlyBudgetUSD *float64 `json:"monthly_budget_usd"`
		Role             *string  `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	p := PrincipalFromContext(r.Context())
	if body.Status != nil {
		st := strings.TrimSpace(*body.Status)
		if st != "active" && st != "disabled" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "status must be active or disabled"})
			return
		}
		if st == "disabled" && (id == p.UserID || id == "user-admin") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "为防止系统锁死，禁止停权当前登录账号或系统默认超级管理员"})
			return
		}
	}
	if body.Role != nil {
		role := normalizeEnterpriseRole(*body.Role)
		if role != "super_admin" && (id == p.UserID || id == "user-admin") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "为防止失去企业管理权，禁止降级当前登录超管或默认超级管理员角色"})
			return
		}
	}
	if body.DisplayName != nil && strings.TrimSpace(*body.DisplayName) != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET display_name=$2, updated_at=NOW() WHERE id=$1`, id, strings.TrimSpace(*body.DisplayName))
	}
	if body.Email != nil {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET email=$2, updated_at=NOW() WHERE id=$1`, id, strings.TrimSpace(*body.Email))
	}
	if body.DepartmentID != nil && strings.TrimSpace(*body.DepartmentID) != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET department_id=$2, updated_at=NOW() WHERE id=$1`, id, strings.TrimSpace(*body.DepartmentID))
	}
	if body.Status != nil {
		st := strings.TrimSpace(*body.Status)
		if st == "disabled" {
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET status=$2, token_version=COALESCE(token_version,1)+1, updated_at=NOW() WHERE id=$1`, id, st)
		} else {
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET status=$2, updated_at=NOW() WHERE id=$1`, id, st)
		}
	}
	if body.MonthlyBudgetUSD != nil {
		b := *body.MonthlyBudgetUSD
		if b < 0 {
			b = 0
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET monthly_budget_usd=$2, updated_at=NOW() WHERE id=$1`, id, b)
	}
	if body.Role != nil {
		role := normalizeEnterpriseRole(*body.Role)
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE users SET role=$2, updated_at=NOW() WHERE id=$1`, id, role)
	}
	s.audit(r.Context(), r, "patch_user", "user", id, map[string]any{
		"status": body.Status, "budget": body.MonthlyBudgetUSD, "role": body.Role, "department_id": body.DepartmentID,
	})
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
		SELECT id, platform, name, mode, app_id, encrypted_secret,
		       COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,''),
		       COALESCE(default_agent_id,''), version_policy, pinned_version, enabled, status, updated_at
		FROM channel_configs ORDER BY platform ASC
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, plat, name, mode, appID, enc, encOutURL, encOutSign, aid, vpol, pver, status string
		var enabled bool
		var ts time.Time
		if rows.Scan(&id, &plat, &name, &mode, &appID, &enc, &encOutURL, &encOutSign, &aid, &vpol, &pver, &enabled, &status, &ts) == nil {
			dec, _ := s.vault.Decrypt(enc)
			decOutURL, _ := s.vault.Decrypt(encOutURL)
			decOutSign, _ := s.vault.Decrypt(encOutSign)
			items = append(items, map[string]any{
				"id": id, "platform": plat, "name": name, "mode": mode,
				"app_id": appID, "has_secret": dec != "", "masked_secret": crypto.Mask(dec),
				"has_outbound_webhook":    decOutURL != "",
				"masked_outbound_webhook": gov.MaskWebhookURL(decOutURL),
				"has_outbound_sign":       decOutSign != "",
				"default_agent_id":        aid, "version_policy": vpol, "pinned_version": pver,
				"enabled": enabled, "status": status, "updated_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleUpdateChannel(w http.ResponseWriter, r *http.Request) {
	plat := r.PathValue("platform")
	var body struct {
		AppID                string `json:"app_id"`
		AppSecret            string `json:"app_secret"`
		OutboundWebhookURL   string `json:"outbound_webhook_url"`
		OutboundSignSecret   string `json:"outbound_sign_secret"`
		ClearOutboundWebhook bool   `json:"clear_outbound_webhook"`
		DefaultAgentID       string `json:"default_agent_id"`
		VersionPolicy        string `json:"version_policy"`
		PinnedVersion        string `json:"pinned_version"`
		Enabled              bool   `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if !body.ClearOutboundWebhook && strings.TrimSpace(body.OutboundWebhookURL) != "" {
		if err := security.ValidateServiceEndpointURL(body.OutboundWebhookURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "IM 主动推送 Webhook 地址不安全：" + err.Error()})
			return
		}
	}
	if body.VersionPolicy == "" {
		body.VersionPolicy = "follow_latest"
	}
	status := "configured"
	if body.Enabled && (body.AppID != "" || body.OutboundWebhookURL != "") {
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
	if body.ClearOutboundWebhook {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE channel_configs SET outbound_webhook_enc='', outbound_sign_enc='', updated_at=NOW() WHERE platform=$1`, plat)
	} else {
		if strings.TrimSpace(body.OutboundWebhookURL) != "" {
			encURL, _ := s.vault.Encrypt(strings.TrimSpace(body.OutboundWebhookURL))
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE channel_configs SET outbound_webhook_enc=$2, updated_at=NOW() WHERE platform=$1`, plat, encURL)
		}
		if strings.TrimSpace(body.OutboundSignSecret) != "" {
			encSign, _ := s.vault.Encrypt(strings.TrimSpace(body.OutboundSignSecret))
			_, _ = s.store.Pool.Exec(r.Context(), `UPDATE channel_configs SET outbound_sign_enc=$2, updated_at=NOW() WHERE platform=$1`, plat, encSign)
		}
	}
	s.audit(r.Context(), r, "update_channel", "channel", plat, map[string]any{
		"enabled": body.Enabled, "version_policy": body.VersionPolicy,
		"updated_outbound_webhook": strings.TrimSpace(body.OutboundWebhookURL) != "",
	})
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

var securityAuditActions = []string{
	"rbac_denied",
	"login_failed",
	"login_rate_limited",
	"upload_blocked_executable",
	"kb_upload_blocked",
	"im_webhook_invalid_signature",
	"im_blocked_unbound",
	"im_blocked_offboarded",
	"api_key_created",
	"api_key_revoked",
	"rollback_agent_version",
	"override_skill_risk",
	"set_user_password",
	"reset_monthly_budgets",
}

func escapeAuditLike(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}

func buildAuditQueryFilters(r *http.Request, p RequestPrincipal) (string, []any) {
	var conds []string
	var args []any
	if !p.IsSuperAdmin() && p.DepartmentID != "" {
		args = append(args, p.DepartmentID, p.UserID)
		conds = append(conds, fmt.Sprintf("(actor_user_id = $%d OR actor_user_id IN (SELECT id FROM users WHERE department_id = $%d))", len(args), len(args)-1))
	}
	q := r.URL.Query()
	if kw := strings.TrimSpace(q.Get("q")); kw != "" {
		args = append(args, escapeAuditLike(kw))
		idx := len(args)
		conds = append(conds, fmt.Sprintf("(actor_name ILIKE '%%' || $%d || '%%' ESCAPE '\\' OR action ILIKE '%%' || $%d || '%%' ESCAPE '\\' OR resource_type ILIKE '%%' || $%d || '%%' ESCAPE '\\' OR resource_id ILIKE '%%' || $%d || '%%' ESCAPE '\\' OR detail::text ILIKE '%%' || $%d || '%%' ESCAPE '\\')", idx, idx, idx, idx, idx))
	}
	if act := strings.TrimSpace(q.Get("action")); act != "" {
		args = append(args, act)
		conds = append(conds, fmt.Sprintf("action = $%d", len(args)))
	}
	if sec := strings.TrimSpace(q.Get("security_only")); sec == "1" || strings.EqualFold(sec, "true") {
		args = append(args, securityAuditActions)
		conds = append(conds, fmt.Sprintf("action = ANY($%d::text[])", len(args)))
	}
	if daysRaw := strings.TrimSpace(q.Get("days")); daysRaw != "" {
		if d, err := strconv.Atoi(daysRaw); err == nil && d > 0 && d <= 365 {
			args = append(args, d)
			conds = append(conds, fmt.Sprintf("created_at >= NOW() - ($%d::int * INTERVAL '1 day')", len(args)))
		}
	}
	if len(conds) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	whereSQL, args := buildAuditQueryFilters(r, p)
	limit := 150
	if lRaw := strings.TrimSpace(r.URL.Query().Get("limit")); lRaw != "" {
		if n, err := strconv.Atoi(lRaw); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	args = append(args, limit)
	query := fmt.Sprintf(`
		SELECT id, actor_user_id, actor_name, channel, action, resource_type, resource_id, detail, ip_addr, created_at
		FROM audit_logs%s ORDER BY created_at DESC LIMIT $%d
	`, whereSQL, len(args))

	rows, err := s.store.Pool.Query(r.Context(), query, args...)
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
	var secAlertCnt int
	if p.IsSuperAdmin() {
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT COUNT(*) FROM audit_logs
			WHERE action = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '7 days'
		`, securityAuditActions).Scan(&secAlertCnt)
	} else {
		_ = s.store.Pool.QueryRow(r.Context(), `
			SELECT COUNT(*) FROM audit_logs
			WHERE action = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '7 days'
			  AND (actor_user_id = $2 OR actor_user_id IN (SELECT id FROM users WHERE department_id = $3))
		`, securityAuditActions, p.UserID, p.DepartmentID).Scan(&secAlertCnt)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"items":                items,
		"count":                len(items),
		"security_alert_count": secAlertCnt,
	})
}

// handleAuditAnomalies summarizes high-signal 7-day security & governance anomalies (dept-isolated for dept_admin).
func (s *Server) handleAuditAnomalies(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"window_days": 7, "risk_level": "low", "total_alerts": 0, "breakdown": []any{},
		})
		return
	}
	tracked := []string{
		"rbac_denied", "auth_login_failed", "auth_login_rate_limited",
		"revoke_user_sessions", "user_offboard_handover", "override_skill_risk",
		"im_webhook_invalid_signature", "upload_blocked_executable", "kb_upload_blocked",
	}
	labels := map[string]string{
		"rbac_denied":                  "越权访问拦截",
		"auth_login_failed":            "密码登录失败",
		"auth_login_rate_limited":      "登录暴力限流",
		"revoke_user_sessions":         "强制踢下线",
		"user_offboard_handover":       "离职停权交接",
		"override_skill_risk":          "高危技能特批",
		"im_webhook_invalid_signature": "IM 验签失败",
		"upload_blocked_executable":    "拦截可执行文件",
		"kb_upload_blocked":            "知识库危件拦截",
	}
	var (
		q    string
		args []any
	)
	if p.IsSuperAdmin() {
		q = `
			SELECT action, COUNT(*)::INT
			FROM audit_logs
			WHERE action = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '7 days'
			GROUP BY action
			ORDER BY COUNT(*) DESC
		`
		args = []any{tracked}
	} else {
		q = `
			SELECT action, COUNT(*)::INT
			FROM audit_logs
			WHERE action = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '7 days'
			  AND (actor_user_id = $2 OR actor_user_id IN (SELECT id FROM users WHERE department_id = $3))
			GROUP BY action
			ORDER BY COUNT(*) DESC
		`
		args = []any{tracked, p.UserID, p.DepartmentID}
	}
	rows, err := s.store.Pool.Query(ctx, q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	total := 0
	highCnt := 0
	breakdown := make([]map[string]any, 0)
	for rows.Next() {
		var act string
		var cnt int
		if rows.Scan(&act, &cnt) == nil {
			total += cnt
			sev := "medium"
			if act == "auth_login_rate_limited" || act == "im_webhook_invalid_signature" || act == "upload_blocked_executable" || act == "override_skill_risk" {
				sev = "high"
				highCnt += cnt
			}
			lbl := labels[act]
			if lbl == "" {
				lbl = act
			}
			breakdown = append(breakdown, map[string]any{
				"action": act, "label": lbl, "count": cnt, "severity": sev,
			})
		}
	}
	risk := "low"
	if highCnt > 0 || total >= 25 {
		risk = "high"
	} else if total >= 5 {
		risk = "medium"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"window_days":  7,
		"risk_level":   risk,
		"total_alerts": total,
		"breakdown":    breakdown,
	})
}

// handleBatchTransferUsers lets a super_admin transfer multiple employees to a target department
// and/or adjust their monthly AI budget in a single atomic transaction.
func (s *Server) handleBatchTransferUsers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		UserIDs          []string `json:"user_ids"`
		DepartmentID     string   `json:"department_id"`
		MonthlyBudgetUSD *float64 `json:"monthly_budget_usd"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的批量调岗参数"})
		return
	}
	seen := make(map[string]bool)
	uids := make([]string, 0, len(body.UserIDs))
	for _, raw := range body.UserIDs {
		id := strings.TrimSpace(raw)
		if id != "" && !seen[id] {
			seen[id] = true
			uids = append(uids, id)
		}
	}
	if len(uids) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少勾选 1 位员工"})
		return
	}
	if len(uids) > 100 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次批量调整最多支持 100 位员工"})
		return
	}
	deptID := strings.TrimSpace(body.DepartmentID)
	if deptID == "" && body.MonthlyBudgetUSD == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少指定目标部门或月度额度"})
		return
	}
	if body.MonthlyBudgetUSD != nil && *body.MonthlyBudgetUSD < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "月度 AI 额度不能为负数"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "updated_count": len(uids)})
		return
	}
	if deptID != "" {
		var exists bool
		if err := s.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM departments WHERE id=$1)`, deptID).Scan(&exists); err != nil || !exists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "目标部门不存在"})
			return
		}
	}
	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "开启批量事务失败"})
		return
	}
	defer tx.Rollback(ctx)

	var updated int64
	if deptID != "" && body.MonthlyBudgetUSD != nil {
		tag, err := tx.Exec(ctx, `UPDATE users SET department_id=$1, monthly_budget_usd=$2, updated_at=NOW() WHERE id = ANY($3::text[])`, deptID, *body.MonthlyBudgetUSD, uids)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		updated = tag.RowsAffected()
	} else if deptID != "" {
		tag, err := tx.Exec(ctx, `UPDATE users SET department_id=$1, updated_at=NOW() WHERE id = ANY($2::text[])`, deptID, uids)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		updated = tag.RowsAffected()
	} else if body.MonthlyBudgetUSD != nil {
		tag, err := tx.Exec(ctx, `UPDATE users SET monthly_budget_usd=$1, updated_at=NOW() WHERE id = ANY($2::text[])`, *body.MonthlyBudgetUSD, uids)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		updated = tag.RowsAffected()
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "提交事务失败：" + err.Error()})
		return
	}
	s.audit(ctx, r, "batch_transfer_users", "user", strings.Join(uids, ","), map[string]any{
		"updated_count": updated, "department_id": deptID, "monthly_budget_usd": body.MonthlyBudgetUSD,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                 true,
		"updated_count":      updated,
		"department_id":      deptID,
		"monthly_budget_usd": body.MonthlyBudgetUSD,
	})
}
