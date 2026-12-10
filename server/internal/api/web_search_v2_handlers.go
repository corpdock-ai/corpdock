package api

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// ==================== v2.0 PLUGGABLE WEB SEARCH SETTINGS API ====================

func (s *Server) handleGetWebSearchSettings(w http.ResponseWriter, r *http.Request) {
	ws := drivers.NewWebSearchEngine(s.store, s.vault)
	cfg := ws.LoadSettings(r.Context())
	decMask := func(enc string) (bool, string) {
		if enc == "" {
			return false, ""
		}
		d, err := s.vault.Decrypt(enc)
		if err != nil || strings.TrimSpace(d) == "" {
			return false, ""
		}
		return true, crypto.Mask(d)
	}
	hasTavily, maskTavily := decMask(cfg.TavilyAPIKeyEnc)
	hasBocha, maskBocha := decMask(cfg.BochaAPIKeyEnc)
	hasBrave, maskBrave := decMask(cfg.BraveAPIKeyEnc)

	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":              cfg.Enabled,
		"provider":             cfg.Provider,
		"max_results":          cfg.MaxResults,
		"searxng_url":          cfg.SearXNGURL,
		"blocked_domains":      cfg.BlockedDomains,
		"has_tavily_api_key":   hasTavily,
		"masked_tavily_key":    maskTavily,
		"has_bocha_api_key":    hasBocha,
		"masked_bocha_key":     maskBocha,
		"has_brave_api_key":    hasBrave,
		"masked_brave_key":     maskBrave,
	})
}

func (s *Server) handleUpdateWebSearchSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Enabled        *bool   `json:"enabled"`
		Provider       string  `json:"provider"`
		MaxResults     int     `json:"max_results"`
		SearXNGURL     *string `json:"searxng_url"`
		TavilyAPIKey   string  `json:"tavily_api_key"`
		BochaAPIKey    string  `json:"bocha_api_key"`
		BraveAPIKey    string  `json:"brave_api_key"`
		BlockedDomains *string `json:"blocked_domains"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	ws := drivers.NewWebSearchEngine(s.store, s.vault)
	cur := ws.LoadSettings(r.Context())
	if body.Enabled != nil {
		cur.Enabled = *body.Enabled
	}
	if strings.TrimSpace(body.Provider) != "" {
		cur.Provider = strings.ToLower(strings.TrimSpace(body.Provider))
	}
	if body.MaxResults > 0 && body.MaxResults <= 15 {
		cur.MaxResults = body.MaxResults
	}
	if body.SearXNGURL != nil {
		ep := strings.TrimSpace(*body.SearXNGURL)
		if ep != "" {
			if err := security.ValidateServiceEndpointURL(ep); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SearXNG URL 非法: " + err.Error()})
				return
			}
		}
		cur.SearXNGURL = ep
	}
	if strings.TrimSpace(body.TavilyAPIKey) != "" {
		if enc, err := s.vault.Encrypt(strings.TrimSpace(body.TavilyAPIKey)); err == nil {
			cur.TavilyAPIKeyEnc = enc
		}
	}
	if strings.TrimSpace(body.BochaAPIKey) != "" {
		if enc, err := s.vault.Encrypt(strings.TrimSpace(body.BochaAPIKey)); err == nil {
			cur.BochaAPIKeyEnc = enc
		}
	}
	if strings.TrimSpace(body.BraveAPIKey) != "" {
		if enc, err := s.vault.Encrypt(strings.TrimSpace(body.BraveAPIKey)); err == nil {
			cur.BraveAPIKeyEnc = enc
		}
	}
	if body.BlockedDomains != nil {
		cur.BlockedDomains = strings.TrimSpace(*body.BlockedDomains)
	}

	raw, _ := json.Marshal(cur)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('web_search_settings', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(raw))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_web_search", "system_settings", "web_search_settings", map[string]any{
		"enabled": cur.Enabled, "provider": cur.Provider,
	})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved", "provider": cur.Provider, "enabled": cur.Enabled})
}

func (s *Server) handleTestWebSearch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Query    string `json:"query"`
		Provider string `json:"provider"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if strings.TrimSpace(body.Query) == "" {
		body.Query = "CloudWeGo Eino Go AI Agent"
	}
	ws := drivers.NewWebSearchEngine(s.store, s.vault)
	items, prov, err := ws.Search(r.Context(), body.Query, 3, body.Provider)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "provider": prov, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "provider": prov, "count": len(items), "items": items})
}
