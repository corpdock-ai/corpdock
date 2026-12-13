package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
)

// WorkspaceBrandingConfig lets each self-hosted SMB customize their workspace name, short logo monogram,
// login welcome banner, and curated brand accent palette without touching code.
type WorkspaceBrandingConfig struct {
	CompanyName   string `json:"company_name"`
	CompanyShort  string `json:"company_short"`
	Subtitle      string `json:"subtitle"`
	WelcomeBanner string `json:"welcome_banner"`
	AccentPreset  string `json:"accent_preset"` // emerald | ocean | indigo | slate | amber
	AccentHex     string `json:"accent_hex"`
}

var allowedBrandAccents = map[string]string{
	"emerald": "#0D9468",
	"ocean":   "#0284C7",
	"indigo":  "#4F46E5",
	"slate":   "#334155",
	"amber":   "#D97706",
}

func defaultWorkspaceBranding() WorkspaceBrandingConfig {
	return WorkspaceBrandingConfig{
		CompanyName:   "企坞 CorpDock",
		CompanyShort:  "C",
		Subtitle:      "企业 AI 办公工作台",
		WelcomeBanner: "",
		AccentPreset:  "emerald",
		AccentHex:     "#0D9468",
	}
}

func normalizeWorkspaceBranding(in WorkspaceBrandingConfig) WorkspaceBrandingConfig {
	def := defaultWorkspaceBranding()
	name := strings.TrimSpace(in.CompanyName)
	if name == "" {
		name = def.CompanyName
	}
	if len([]rune(name)) > 40 {
		name = string([]rune(name)[:40])
	}
	short := strings.TrimSpace(in.CompanyShort)
	if short == "" {
		rs := []rune(name)
		if len(rs) > 0 {
			short = strings.ToUpper(string(rs[:1]))
		} else {
			short = "C"
		}
	}
	if len([]rune(short)) > 2 {
		short = string([]rune(short)[:2])
	}
	sub := strings.TrimSpace(in.Subtitle)
	if sub == "" {
		sub = def.Subtitle
	}
	if len([]rune(sub)) > 60 {
		sub = string([]rune(sub)[:60])
	}
	welcome := strings.TrimSpace(in.WelcomeBanner)
	if len([]rune(welcome)) > 160 {
		welcome = string([]rune(welcome)[:160])
	}
	preset := strings.ToLower(strings.TrimSpace(in.AccentPreset))
	hex, ok := allowedBrandAccents[preset]
	if !ok {
		preset = "emerald"
		hex = allowedBrandAccents["emerald"]
	}
	return WorkspaceBrandingConfig{
		CompanyName:   name,
		CompanyShort:  short,
		Subtitle:      sub,
		WelcomeBanner: welcome,
		AccentPreset:  preset,
		AccentHex:     hex,
	}
}

func (s *Server) loadWorkspaceBranding(ctx context.Context) WorkspaceBrandingConfig {
	cfg := defaultWorkspaceBranding()
	if s.store == nil || s.store.Pool == nil {
		return cfg
	}
	var raw []byte
	if err := s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='workspace_branding'`).Scan(&raw); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &cfg)
	}
	return normalizeWorkspaceBranding(cfg)
}

func (s *Server) handleGetWorkspaceBranding(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.loadWorkspaceBranding(r.Context()))
}

func (s *Server) handleUpdateWorkspaceBranding(w http.ResponseWriter, r *http.Request) {
	var body WorkspaceBrandingConfig
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的品牌配置格式"})
		return
	}
	cfg := normalizeWorkspaceBranding(body)
	raw, _ := json.Marshal(cfg)
	if s.store != nil && s.store.Pool != nil {
		if _, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO system_settings (key, value, updated_at)
			VALUES ('workspace_branding', $1::jsonb, NOW())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
		`, string(raw)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "保存品牌定制失败：" + err.Error()})
			return
		}
	}
	s.audit(r.Context(), r, "update_workspace_branding", "system_settings", "workspace_branding", map[string]any{
		"company_name":  cfg.CompanyName,
		"accent_preset": cfg.AccentPreset,
	})
	writeJSON(w, http.StatusOK, cfg)
}
