package drivers

import (
	"encoding/json"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	DefaultFailoverThreshold = 3
	DefaultFailoverCooldown  = 120 // seconds
	MinFailoverThreshold     = 1
	MaxFailoverThreshold     = 10
	MinFailoverCooldown      = 15
	MaxFailoverCooldown      = 3600
	PrimaryChannelID         = "primary"
)

// FailoverChannel represents one ordered backup channel attached to a model_provider.
// Mode == "inline" carries its own BaseURL + encrypted API key + optional ModelID override
// (blank ModelID inherits primary's model_id, e.g. same deepseek-v4.1-flash on another relay/direct endpoint;
// non-blank ModelID allows switching to a different model such as deepseek-chat).
// Mode == "model_ref" reuses an existing enabled model_providers row by RefModelID without re-entering API keys.
type FailoverChannel struct {
	ID              string `json:"id"`
	Label           string `json:"label"`
	Mode            string `json:"mode"` // "inline" | "model_ref"
	BaseURL         string `json:"base_url,omitempty"`
	APIKeyEncrypted string `json:"api_key_encrypted,omitempty"`
	ModelID         string `json:"model_id,omitempty"`
	RefModelID      string `json:"ref_model_id,omitempty"`
	Enabled         bool   `json:"enabled"`
}

// FailoverConfig is stored in model_providers.failover_config (JSONB).
type FailoverConfig struct {
	Enabled          bool              `json:"enabled"`
	FailureThreshold int               `json:"failure_threshold"`
	CooldownSeconds  int               `json:"cooldown_seconds"`
	Channels         []FailoverChannel `json:"channels"`
}

// Normalize clamps policy bounds while preserving strict single-channel semantics when no backups exist.
func (c *FailoverConfig) Normalize() {
	if c.FailureThreshold < MinFailoverThreshold {
		c.FailureThreshold = DefaultFailoverThreshold
	} else if c.FailureThreshold > MaxFailoverThreshold {
		c.FailureThreshold = MaxFailoverThreshold
	}
	if c.CooldownSeconds < MinFailoverCooldown {
		c.CooldownSeconds = DefaultFailoverCooldown
	} else if c.CooldownSeconds > MaxFailoverCooldown {
		c.CooldownSeconds = MaxFailoverCooldown
	}
	if c.Channels == nil {
		c.Channels = []FailoverChannel{}
	}
}

// ParseFailoverConfig unmarshals raw JSONB into a normalized FailoverConfig.
func ParseFailoverConfig(raw []byte) FailoverConfig {
	var cfg FailoverConfig
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &cfg)
	}
	cfg.Normalize()
	return cfg
}

// ResolvedChannel is a decrypted, ready-to-invoke endpoint in a model's ordered execution chain.
type ResolvedChannel struct {
	ChannelID        string
	Label            string
	BaseURL          string
	APIKey           string
	ModelID          string
	SourceModelID    string // model_providers.id for billing/audit tracking
	IsPrimary        bool
	SupportsVision   bool
	MaxContextTokens int
}

// ChannelCircuitSnapshot exposes live health/circuit state for UI & observability.
type ChannelCircuitSnapshot struct {
	ChannelID            string `json:"channel_id"`
	Label                string `json:"label"`
	ModelID              string `json:"model_id"`
	BaseURL              string `json:"base_url"`
	IsPrimary            bool   `json:"is_primary"`
	State                string `json:"state"` // "closed" | "open" | "half_open"
	ConsecutiveFailures  int    `json:"consecutive_failures"`
	TotalFailures        int    `json:"total_failures"`
	TotalSuccesses       int    `json:"total_successes"`
	CooldownRemainingSec int    `json:"cooldown_remaining_sec"`
	LastError            string `json:"last_error,omitempty"`
	LastFailureAt        string `json:"last_failure_at,omitempty"`
	LastSuccessAt        string `json:"last_success_at,omitempty"`
}

// ProviderFailoverRuntime summarizes a model's live multi-channel routing status.
type ProviderFailoverRuntime struct {
	MultiChannelActive bool                     `json:"multi_channel_active"`
	ActiveChannelID    string                   `json:"active_channel_id"`
	ActiveChannelLabel string                   `json:"active_channel_label"`
	TrippedCount       int                      `json:"tripped_count"`
	ChannelStates      []ChannelCircuitSnapshot `json:"channel_states"`
}

type channelHealthState struct {
	consecutiveFailures int
	totalFailures       int
	totalSuccesses      int
	lastError           string
	lastFailureAt       time.Time
	lastSuccessAt       time.Time
	openUntil           time.Time
}

// ModelCircuitBreaker manages thread-safe per-(providerID, channelID) circuit states.
type ModelCircuitBreaker struct {
	mu     sync.RWMutex
	states map[string]*channelHealthState // key: providerID + "|" + channelID
	nowFn  func() time.Time
}

// NewModelCircuitBreaker creates a circuit breaker registry (customizable clock for deterministic tests).
func NewModelCircuitBreaker() *ModelCircuitBreaker {
	return &ModelCircuitBreaker{
		states: make(map[string]*channelHealthState),
		nowFn:  time.Now,
	}
}

// GlobalModelCircuitBreaker is shared by the agent runtime and model management HTTP APIs.
var GlobalModelCircuitBreaker = NewModelCircuitBreaker()

func cbKey(providerID, channelID string) string {
	return strings.TrimSpace(providerID) + "|" + strings.TrimSpace(channelID)
}

func (cb *ModelCircuitBreaker) now() time.Time {
	if cb != nil && cb.nowFn != nil {
		return cb.nowFn()
	}
	return time.Now()
}

// OrderedCandidates returns channels in optimal execution order for the next request:
//   - If only 1 channel exists (or failover disabled), ALWAYS returns that single channel unchanged.
//   - If multiple channels exist, CLOSED and HALF-OPEN (cooldown expired) channels come first in configured
//     priority order, followed by OPEN (cooling down) channels sorted by earliest cooldown expiry as last-resort fallback.
func (cb *ModelCircuitBreaker) OrderedCandidates(providerID string, channels []ResolvedChannel, cfg FailoverConfig) []ResolvedChannel {
	if len(channels) <= 1 || !cfg.Enabled {
		if len(channels) == 0 {
			return nil
		}
		return []ResolvedChannel{channels[0]}
	}
	now := cb.now()
	cb.mu.RLock()
	defer cb.mu.RUnlock()

	type openEntry struct {
		ch        ResolvedChannel
		openUntil time.Time
		origIdx   int
	}
	ready := make([]ResolvedChannel, 0, len(channels))
	cooling := make([]openEntry, 0)

	for i, ch := range channels {
		st := cb.states[cbKey(providerID, ch.ChannelID)]
		if st != nil && now.Before(st.openUntil) {
			cooling = append(cooling, openEntry{ch: ch, openUntil: st.openUntil, origIdx: i})
		} else {
			ready = append(ready, ch)
		}
	}
	sort.Slice(cooling, func(i, j int) bool {
		if !cooling[i].openUntil.Equal(cooling[j].openUntil) {
			return cooling[i].openUntil.Before(cooling[j].openUntil)
		}
		return cooling[i].origIdx < cooling[j].origIdx
	})
	for _, ce := range cooling {
		ready = append(ready, ce.ch)
	}
	return ready
}

// RecordSuccess clears consecutive failures and closes the circuit for (providerID, channelID).
func (cb *ModelCircuitBreaker) RecordSuccess(providerID, channelID string) {
	if cb == nil || strings.TrimSpace(providerID) == "" || strings.TrimSpace(channelID) == "" {
		return
	}
	now := cb.now()
	k := cbKey(providerID, channelID)
	cb.mu.Lock()
	defer cb.mu.Unlock()
	st, ok := cb.states[k]
	if !ok {
		st = &channelHealthState{}
		cb.states[k] = st
	}
	st.consecutiveFailures = 0
	st.totalSuccesses++
	st.lastSuccessAt = now
	st.lastError = ""
	st.openUntil = time.Time{}
}

// RecordFailure records a channel call failure. When multiChannelActive is true and consecutive failures
// reach cfg.FailureThreshold, the circuit opens for cfg.CooldownSeconds so subsequent requests skip straight
// to the next healthy backup channel without wasting retry latency.
func (cb *ModelCircuitBreaker) RecordFailure(providerID, channelID string, cfg FailoverConfig, multiChannelActive bool, errMsg string) (consec int, tripped bool) {
	if cb == nil || strings.TrimSpace(providerID) == "" || strings.TrimSpace(channelID) == "" {
		return 0, false
	}
	cfg.Normalize()
	now := cb.now()
	k := cbKey(providerID, channelID)
	cb.mu.Lock()
	defer cb.mu.Unlock()
	st, ok := cb.states[k]
	if !ok {
		st = &channelHealthState{}
		cb.states[k] = st
	}
	st.consecutiveFailures++
	st.totalFailures++
	st.lastFailureAt = now
	if r := []rune(errMsg); len(r) > 280 {
		errMsg = string(r[:280])
	}
	st.lastError = errMsg
	if multiChannelActive && cfg.Enabled && st.consecutiveFailures >= cfg.FailureThreshold {
		st.openUntil = now.Add(time.Duration(cfg.CooldownSeconds) * time.Second)
		tripped = true
	}
	return st.consecutiveFailures, tripped
}

// ResetProvider clears circuit state for all channels belonging to providerID.
func (cb *ModelCircuitBreaker) ResetProvider(providerID string) int {
	if cb == nil || strings.TrimSpace(providerID) == "" {
		return 0
	}
	prefix := strings.TrimSpace(providerID) + "|"
	cb.mu.Lock()
	defer cb.mu.Unlock()
	cleared := 0
	for k := range cb.states {
		if strings.HasPrefix(k, prefix) {
			delete(cb.states, k)
			cleared++
		}
	}
	return cleared
}

// SnapshotProvider returns live per-channel circuit telemetry and the currently preferred channel.
func (cb *ModelCircuitBreaker) SnapshotProvider(providerID string, channels []ResolvedChannel, cfg FailoverConfig) ProviderFailoverRuntime {
	cfg.Normalize()
	multi := cfg.Enabled && len(channels) > 1
	rt := ProviderFailoverRuntime{
		MultiChannelActive: multi,
		ChannelStates:      make([]ChannelCircuitSnapshot, 0, len(channels)),
	}
	if len(channels) == 0 {
		return rt
	}
	now := cb.now()
	cb.mu.RLock()
	for _, ch := range channels {
		snap := ChannelCircuitSnapshot{
			ChannelID: ch.ChannelID,
			Label:     ch.Label,
			ModelID:   ch.ModelID,
			BaseURL:   ch.BaseURL,
			IsPrimary: ch.IsPrimary,
			State:     "closed",
		}
		if st := cb.states[cbKey(providerID, ch.ChannelID)]; st != nil {
			snap.ConsecutiveFailures = st.consecutiveFailures
			snap.TotalFailures = st.totalFailures
			snap.TotalSuccesses = st.totalSuccesses
			snap.LastError = st.lastError
			if !st.lastFailureAt.IsZero() {
				snap.LastFailureAt = st.lastFailureAt.UTC().Format(time.RFC3339)
			}
			if !st.lastSuccessAt.IsZero() {
				snap.LastSuccessAt = st.lastSuccessAt.UTC().Format(time.RFC3339)
			}
			if !st.openUntil.IsZero() {
				if now.Before(st.openUntil) {
					snap.State = "open"
					snap.CooldownRemainingSec = int(st.openUntil.Sub(now).Seconds()) + 1
					rt.TrippedCount++
				} else if st.consecutiveFailures > 0 {
					snap.State = "half_open"
				}
			}
		}
		rt.ChannelStates = append(rt.ChannelStates, snap)
	}
	cb.mu.RUnlock()

	ordered := cb.OrderedCandidates(providerID, channels, cfg)
	if len(ordered) > 0 {
		rt.ActiveChannelID = ordered[0].ChannelID
		rt.ActiveChannelLabel = ordered[0].Label
	}
	return rt
}
