package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

type failoverChannelInput struct {
	ID         string `json:"id"`
	Label      string `json:"label"`
	Mode       string `json:"mode"` // "inline" | "model_ref"
	BaseURL    string `json:"base_url"`
	APIKey     string `json:"api_key"`
	ModelID    string `json:"model_id"`
	RefModelID string `json:"ref_model_id"`
	Enabled    *bool  `json:"enabled"`
}

type failoverConfigInput struct {
	Enabled          *bool                  `json:"enabled"`
	FailureThreshold *int                   `json:"failure_threshold"`
	CooldownSeconds  *int                   `json:"cooldown_seconds"`
	Channels         []failoverChannelInput `json:"channels"`
}

type modelSummaryBrief struct {
	ID      string
	Name    string
	BaseURL string
	ModelID string
	Enabled bool
	HasKey  bool
}

// sanitizeAndEncryptFailoverConfig validates SSRF on inline backup URLs, prevents self-references,
// encrypts newly provided backup API keys with AES-256-GCM, and preserves existing encrypted keys when blank.
func (s *Server) sanitizeAndEncryptFailoverConfig(
	ctx context.Context,
	existingRaw []byte,
	selfModelID string,
	input *failoverConfigInput,
) (string, error) {
	if input == nil {
		return "", nil
	}
	existing := drivers.ParseFailoverConfig(existingRaw)
	existingKeyByID := map[string]string{}
	for _, ch := range existing.Channels {
		if ch.ID != "" && ch.APIKeyEncrypted != "" {
			existingKeyByID[ch.ID] = ch.APIKeyEncrypted
		}
	}

	out := drivers.FailoverConfig{
		Enabled:          true,
		FailureThreshold: drivers.DefaultFailoverThreshold,
		CooldownSeconds:  drivers.DefaultFailoverCooldown,
		Channels:         make([]drivers.FailoverChannel, 0, len(input.Channels)),
	}
	if input.Enabled != nil {
		out.Enabled = *input.Enabled
	}
	if input.FailureThreshold != nil {
		out.FailureThreshold = *input.FailureThreshold
	}
	if input.CooldownSeconds != nil {
		out.CooldownSeconds = *input.CooldownSeconds
	}
	out.Normalize()

	seenIDs := map[string]bool{}
	for idx, chIn := range input.Channels {
		mode := strings.ToLower(strings.TrimSpace(chIn.Mode))
		if mode != "model_ref" {
			mode = "inline"
		}
		enabled := true
		if chIn.Enabled != nil {
			enabled = *chIn.Enabled
		}
		cid := strings.TrimSpace(chIn.ID)
		if cid == "" || cid == drivers.PrimaryChannelID || seenIDs[cid] {
			cid = "ch-" + uuid.NewString()[:8]
		}
		seenIDs[cid] = true

		label := strings.TrimSpace(chIn.Label)
		if mode == "model_ref" {
			refID := strings.TrimSpace(chIn.RefModelID)
			if refID == "" {
				return "", fmt.Errorf("第 %d 个备用渠道未选择要复用的模型", idx+1)
			}
			if selfModelID != "" && refID == selfModelID {
				return "", fmt.Errorf("第 %d 个备用渠道不能引用主模型自身", idx+1)
			}
			if s.store != nil && s.store.Pool != nil {
				var exists bool
				if err := s.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM model_providers WHERE id=$1)`, refID).Scan(&exists); err != nil || !exists {
					return "", fmt.Errorf("第 %d 个备用渠道引用的模型不存在 (%s)", idx+1, refID)
				}
			}
			out.Channels = append(out.Channels, drivers.FailoverChannel{
				ID:         cid,
				Label:      label,
				Mode:       "model_ref",
				RefModelID: refID,
				Enabled:    enabled,
			})
			continue
		}

		// Inline custom channel (can use same model_id as primary or another model_id)
		baseURL := strings.TrimSpace(chIn.BaseURL)
		if baseURL == "" {
			return "", fmt.Errorf("第 %d 个自定义备用渠道缺少 API Base URL", idx+1)
		}
		if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
			return "", fmt.Errorf("第 %d 个备用渠道地址校验失败: %w", idx+1, err)
		}
		encKey := existingKeyByID[cid]
		if rawKey := strings.TrimSpace(chIn.APIKey); rawKey != "" {
			enc, err := s.vault.Encrypt(rawKey)
			if err != nil {
				return "", fmt.Errorf("加密第 %d 个备用渠道 API Key 失败: %w", idx+1, err)
			}
			encKey = enc
		}
		out.Channels = append(out.Channels, drivers.FailoverChannel{
			ID:              cid,
			Label:           label,
			Mode:            "inline",
			BaseURL:         baseURL,
			APIKeyEncrypted: encKey,
			ModelID:         strings.TrimSpace(chIn.ModelID),
			Enabled:         enabled,
		})
	}

	raw, err := json.Marshal(out)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// presentFailoverConfigForAPI strips all encrypted API keys and enriches model_ref entries with target metadata.
func (s *Server) presentFailoverConfigForAPI(cfg drivers.FailoverConfig, byID map[string]modelSummaryBrief) map[string]any {
	cfg.Normalize()
	channels := make([]map[string]any, 0, len(cfg.Channels))
	for _, ch := range cfg.Channels {
		mode := strings.ToLower(strings.TrimSpace(ch.Mode))
		if mode != "model_ref" {
			mode = "inline"
		}
		item := map[string]any{
			"id":           ch.ID,
			"label":        ch.Label,
			"mode":         mode,
			"enabled":      ch.Enabled,
			"base_url":     ch.BaseURL,
			"model_id":     ch.ModelID,
			"ref_model_id": ch.RefModelID,
		}
		if mode == "model_ref" {
			if ref, ok := byID[ch.RefModelID]; ok {
				item["ref_model_name"] = ref.Name
				item["ref_model_code"] = ref.ModelID
				item["ref_base_url"] = ref.BaseURL
				item["has_api_key"] = ref.HasKey
				item["ref_enabled"] = ref.Enabled
			} else {
				item["has_api_key"] = false
				item["ref_enabled"] = false
			}
		} else {
			dec := ""
			if ch.APIKeyEncrypted != "" && s.vault != nil {
				dec, _ = s.vault.Decrypt(ch.APIKeyEncrypted)
			}
			item["has_api_key"] = dec != ""
			item["masked_api_key"] = crypto.Mask(dec)
		}
		channels = append(channels, item)
	}
	return map[string]any{
		"enabled":           cfg.Enabled,
		"failure_threshold": cfg.FailureThreshold,
		"cooldown_seconds":  cfg.CooldownSeconds,
		"channels":          channels,
	}
}

func buildFailoverRuntimeSnapshot(
	providerID, providerName, baseURL, modelID string,
	cfg drivers.FailoverConfig,
	byID map[string]modelSummaryBrief,
) drivers.ProviderFailoverRuntime {
	cfg.Normalize()
	resolved := []drivers.ResolvedChannel{
		{
			ChannelID: drivers.PrimaryChannelID,
			Label:     strings.TrimSpace(providerName) + "（主渠道）",
			BaseURL:   baseURL,
			ModelID:   modelID,
			IsPrimary: true,
		},
	}
	if cfg.Enabled {
		for idx, ch := range cfg.Channels {
			if !ch.Enabled {
				continue
			}
			cid := strings.TrimSpace(ch.ID)
			if cid == "" {
				cid = fmt.Sprintf("ch-%d", idx+1)
			}
			if strings.ToLower(strings.TrimSpace(ch.Mode)) == "model_ref" {
				ref, ok := byID[ch.RefModelID]
				if !ok || !ref.Enabled || !ref.HasKey {
					continue
				}
				lbl := strings.TrimSpace(ch.Label)
				if lbl == "" {
					lbl = ref.Name
				}
				resolved = append(resolved, drivers.ResolvedChannel{
					ChannelID: cid,
					Label:     lbl,
					BaseURL:   ref.BaseURL,
					ModelID:   ref.ModelID,
					IsPrimary: false,
				})
				continue
			}
			if strings.TrimSpace(ch.BaseURL) == "" || ch.APIKeyEncrypted == "" {
				continue
			}
			mid := strings.TrimSpace(ch.ModelID)
			if mid == "" {
				mid = modelID
			}
			lbl := strings.TrimSpace(ch.Label)
			if lbl == "" {
				lbl = fmt.Sprintf("备用渠道 #%d", idx+1)
			}
			resolved = append(resolved, drivers.ResolvedChannel{
				ChannelID: cid,
				Label:     lbl,
				BaseURL:   ch.BaseURL,
				ModelID:   mid,
				IsPrimary: false,
			})
		}
	}
	return drivers.GlobalModelCircuitBreaker.SnapshotProvider(providerID, resolved, cfg)
}

func (s *Server) handleResetModelFailover(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅管理员可重置模型渠道熔断状态"})
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "model id required"})
		return
	}
	cleared := drivers.GlobalModelCircuitBreaker.ResetProvider(id)
	s.audit(r.Context(), r, "reset_model_failover", "model_provider", id, map[string]any{"cleared_channels": cleared})
	writeJSON(w, http.StatusOK, map[string]any{
		"id":               id,
		"cleared_channels": cleared,
		"status":           "reset",
	})
}
