package drivers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// PlatformRuntimeStats tracks live runtime telemetry & last official API verification per IM platform.
type PlatformRuntimeStats struct {
	Platform           string     `json:"platform"`
	InboundMessages    int64      `json:"inbound_messages"`
	BlockedMessages    int64      `json:"blocked_messages"`
	DedupDropped       int64      `json:"dedup_dropped"`
	SignatureRejected  int64      `json:"signature_rejected"`
	CardCallbacks      int64      `json:"card_callbacks"`
	OutboundMessages   int64      `json:"outbound_messages"`
	OutboundFailed     int64      `json:"outbound_failed"`
	LastInboundAt      *time.Time `json:"last_inbound_at,omitempty"`
	LastOutboundAt     *time.Time `json:"last_outbound_at,omitempty"`
	LastCheckAt        *time.Time `json:"last_check_at,omitempty"`
	LastCheckOK        bool       `json:"last_check_ok"`
	LastCheckLatencyMs int64      `json:"last_check_latency_ms"`
	LastCheckMessage   string     `json:"last_check_message,omitempty"`
}

// IMConnectionTestResult is returned by POST /api/v1/channels/{platform}/test-connection.
type IMConnectionTestResult struct {
	Platform     string `json:"platform"`
	Configured   bool   `json:"configured"`
	OK           bool   `json:"ok"`
	Endpoint     string `json:"endpoint"`
	LatencyMs    int64  `json:"latency_ms"`
	ErrorCode    string `json:"error_code,omitempty"`
	TokenExpires int    `json:"token_expires_sec,omitempty"`
	Message      string `json:"message"`
}

// IMManager maintains per-platform live bridge metrics and executes safe credential probes
// against official Feishu, DingTalk, and WeCom OpenAPI token endpoints.
type IMManager struct {
	mu            sync.Mutex
	stats         map[string]*PlatformRuntimeStats
	dedupCache    map[string]time.Time
	dedupTTL      time.Duration
	sessionEpochs map[string]int
	httpClient    *http.Client
	endpointURLs  map[string]string // optional override for deterministic unit tests
}

func NewIMManager() *IMManager {
	return &IMManager{
		stats: map[string]*PlatformRuntimeStats{
			"feishu":   {Platform: "feishu"},
			"dingtalk": {Platform: "dingtalk"},
			"wecom":    {Platform: "wecom"},
		},
		dedupCache:    make(map[string]time.Time),
		dedupTTL:      5 * time.Minute,
		sessionEpochs: make(map[string]int),
		httpClient:    &http.Client{Timeout: 8 * time.Second},
		endpointURLs: map[string]string{
			"feishu":   "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
			"dingtalk": "https://api.dingtalk.com/v1.0/oauth2/accessToken",
			"wecom":    "https://qyapi.weixin.qq.com/cgi-bin/gettoken",
		},
	}
}

const (
	maxIMDedupEntries  = 4096
	maxIMSessionEpochs = 4096
)

// CheckAndMarkEvent deduplicates retried IM webhook deliveries (e.g. Feishu 3s timeout retries)
// using a strictly bounded in-memory TTL cache keyed by platform + message/event ID.
func (m *IMManager) CheckAndMarkEvent(platform, eventID string) bool {
	if m == nil {
		return false
	}
	id := strings.TrimSpace(eventID)
	if id == "" {
		return false
	}
	plat := strings.ToLower(strings.TrimSpace(platform))
	key := plat + ":" + id
	now := time.Now()
	ttl := m.dedupTTL
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if exp, ok := m.dedupCache[key]; ok && now.Before(exp) {
		st := m.ensureLocked(plat)
		st.DedupDropped++
		return true
	}
	if len(m.dedupCache) >= 512 {
		for k, exp := range m.dedupCache {
			if now.After(exp) {
				delete(m.dedupCache, k)
			}
		}
	}
	// Hard cap against unique-ID flood attacks within the TTL window
	if len(m.dedupCache) >= maxIMDedupEntries {
		// Evict earliest-expiring entries down to 75% capacity
		target := maxIMDedupEntries * 3 / 4
		for len(m.dedupCache) >= target {
			var oldestKey string
			var oldestExp time.Time
			first := true
			for k, exp := range m.dedupCache {
				if first || exp.Before(oldestExp) {
					oldestKey = k
					oldestExp = exp
					first = false
				}
			}
			if oldestKey == "" {
				break
			}
			delete(m.dedupCache, oldestKey)
		}
	}
	m.dedupCache[key] = now.Add(ttl)
	return false
}

// DedupCacheSize returns the current number of cached event keys (primarily for tests & telemetry).
func (m *IMManager) DedupCacheSize() int {
	if m == nil {
		return 0
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.dedupCache)
}

// RecordSignatureRejected increments the per-platform invalid signature / replay counter.
func (m *IMManager) RecordSignatureRejected(platform string) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(platform)
	st.SignatureRejected++
}

// ResolveChatSessionID maps a (platform, chatID, userID) tuple to a stable multi-turn session ID
// so IM conversations retain context across messages until the user invokes /new or /reset.
func (m *IMManager) ResolveChatSessionID(platform, chatID, userID string) string {
	plat := strings.ToLower(strings.TrimSpace(platform))
	baseKey := plat + "|" + strings.TrimSpace(chatID) + "|" + strings.TrimSpace(userID)
	sum := sha256.Sum256([]byte(baseKey))
	shortHash := hex.EncodeToString(sum[:])[:10]

	epoch := 0
	if m != nil {
		m.mu.Lock()
		epoch = m.sessionEpochs[baseKey]
		m.mu.Unlock()
	}
	if epoch == 0 {
		return fmt.Sprintf("sess-im-%s-%s", plat, shortHash)
	}
	return fmt.Sprintf("sess-im-%s-%s-e%d", plat, shortHash, epoch)
}

// RotateChatSession advances the epoch for (platform, chatID, userID) to start a fresh conversation.
func (m *IMManager) RotateChatSession(platform, chatID, userID string) string {
	plat := strings.ToLower(strings.TrimSpace(platform))
	baseKey := plat + "|" + strings.TrimSpace(chatID) + "|" + strings.TrimSpace(userID)
	if m != nil {
		m.mu.Lock()
		if len(m.sessionEpochs) >= maxIMSessionEpochs {
			// Prevent unbounded growth on synthetic chat IDs
			if _, exists := m.sessionEpochs[baseKey]; !exists {
				for k := range m.sessionEpochs {
					delete(m.sessionEpochs, k)
					if len(m.sessionEpochs) < maxIMSessionEpochs*3/4 {
						break
					}
				}
			}
		}
		m.sessionEpochs[baseKey]++
		m.mu.Unlock()
	}
	return m.ResolveChatSessionID(plat, chatID, userID)
}

func (m *IMManager) ensureLocked(platform string) *PlatformRuntimeStats {
	p := strings.ToLower(strings.TrimSpace(platform))
	st, ok := m.stats[p]
	if !ok {
		st = &PlatformRuntimeStats{Platform: p}
		m.stats[p] = st
	}
	return st
}

func (m *IMManager) RecordInbound(platform string, blocked bool) {
	if m == nil {
		return
	}
	now := time.Now().UTC()
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(platform)
	st.InboundMessages++
	if blocked {
		st.BlockedMessages++
	}
	st.LastInboundAt = &now
}

func (m *IMManager) RecordCardCallback(platform string) {
	if m == nil {
		return
	}
	now := time.Now().UTC()
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(platform)
	st.CardCallbacks++
	st.LastInboundAt = &now
}

func (m *IMManager) RecordOutbound(platform string, ok bool) {
	if m == nil {
		return
	}
	now := time.Now().UTC()
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(platform)
	st.OutboundMessages++
	if !ok {
		st.OutboundFailed++
	}
	st.LastOutboundAt = &now
}

func (m *IMManager) Snapshot(platform string) PlatformRuntimeStats {
	if m == nil {
		return PlatformRuntimeStats{Platform: strings.ToLower(platform)}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(platform)
	cp := *st
	return cp
}

func (m *IMManager) recordCheck(res IMConnectionTestResult) {
	if m == nil {
		return
	}
	now := time.Now().UTC()
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.ensureLocked(res.Platform)
	st.LastCheckAt = &now
	st.LastCheckOK = res.OK
	st.LastCheckLatencyMs = res.LatencyMs
	st.LastCheckMessage = res.Message
}

// TestPlatformCredentials probes the official OpenAPI token endpoint for Feishu / DingTalk / WeCom.
// Credentials and issued access tokens are NEVER returned or logged.
func (m *IMManager) TestPlatformCredentials(ctx context.Context, platform, appID, appSecret string) IMConnectionTestResult {
	plat := strings.ToLower(strings.TrimSpace(platform))
	appID = strings.TrimSpace(appID)
	appSecret = strings.TrimSpace(appSecret)

	endpoint := m.endpointURLs[plat]
	if endpoint == "" {
		res := IMConnectionTestResult{
			Platform: plat, Configured: false, OK: false,
			ErrorCode: "unsupported_platform",
			Message:   fmt.Sprintf("不支持的 IM 平台: %s（仅支持 feishu / dingtalk / wecom）", plat),
		}
		m.recordCheck(res)
		return res
	}

	if appID == "" || appSecret == "" {
		missing := []string{}
		if appID == "" {
			missing = append(missing, "App ID / CorpID")
		}
		if appSecret == "" {
			missing = append(missing, "App Secret")
		}
		res := IMConnectionTestResult{
			Platform:   plat,
			Configured: false,
			OK:         false,
			Endpoint:   endpoint,
			ErrorCode:  "missing_credentials",
			Message:    fmt.Sprintf("尚未配置 %s，请先在卡片填写并保存后再执行官方接口连通真测（当前仍可使用下方三端联调台本地演练）。", strings.Join(missing, "、")),
		}
		m.recordCheck(res)
		return res
	}

	start := time.Now()
	var res IMConnectionTestResult
	res.Platform = plat
	res.Configured = true
	res.Endpoint = endpoint

	switch plat {
	case "feishu":
		payload, _ := json.Marshal(map[string]string{"app_id": appID, "app_secret": appSecret})
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if reqErr != nil {
			res.ErrorCode = "invalid_url"
			res.Message = "飞书接口地址格式无效: " + reqErr.Error()
			m.recordCheck(res)
			return res
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
		resp, err := m.httpClient.Do(req)
		res.LatencyMs = time.Since(start).Milliseconds()
		if err != nil {
			res.ErrorCode = "network_error"
			res.Message = "无法连接飞书开放平台接口: " + err.Error()
			m.recordCheck(res)
			return res
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
		var parsed struct {
			Code              int    `json:"code"`
			Msg               string `json:"msg"`
			TenantAccessToken string `json:"tenant_access_token"`
			Expire            int    `json:"expire"`
		}
		_ = json.Unmarshal(body, &parsed)
		if resp.StatusCode == http.StatusOK && parsed.Code == 0 && parsed.TenantAccessToken != "" {
			res.OK = true
			res.TokenExpires = parsed.Expire
			res.Message = fmt.Sprintf("飞书凭证鉴权成功（tenant_access_token 有效 %ds，耗时 %dms）", parsed.Expire, res.LatencyMs)
		} else {
			res.ErrorCode = fmt.Sprintf("feishu_%d", parsed.Code)
			msg := strings.TrimSpace(parsed.Msg)
			if msg == "" {
				msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
			}
			res.Message = fmt.Sprintf("飞书开放平台拒绝鉴权（code=%d）：%s", parsed.Code, msg)
		}

	case "dingtalk":
		payload, _ := json.Marshal(map[string]string{"appKey": appID, "appSecret": appSecret})
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if reqErr != nil {
			res.ErrorCode = "invalid_url"
			res.Message = "钉钉接口地址格式无效: " + reqErr.Error()
			m.recordCheck(res)
			return res
		}
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
		resp, err := m.httpClient.Do(req)
		res.LatencyMs = time.Since(start).Milliseconds()
		if err != nil {
			res.ErrorCode = "network_error"
			res.Message = "无法连接钉钉开放平台接口: " + err.Error()
			m.recordCheck(res)
			return res
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
		var parsed struct {
			AccessToken string `json:"accessToken"`
			ExpireIn    int    `json:"expireIn"`
			Code        string `json:"code"`
			Message     string `json:"message"`
		}
		_ = json.Unmarshal(body, &parsed)
		if resp.StatusCode == http.StatusOK && parsed.AccessToken != "" {
			res.OK = true
			res.TokenExpires = parsed.ExpireIn
			res.Message = fmt.Sprintf("钉钉凭证鉴权成功（accessToken 有效 %ds，耗时 %dms）", parsed.ExpireIn, res.LatencyMs)
		} else {
			res.ErrorCode = parsed.Code
			if res.ErrorCode == "" {
				res.ErrorCode = fmt.Sprintf("http_%d", resp.StatusCode)
			}
			msg := strings.TrimSpace(parsed.Message)
			if msg == "" {
				msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
			}
			res.Message = fmt.Sprintf("钉钉开放平台拒绝鉴权（%s）：%s", res.ErrorCode, msg)
		}

	case "wecom":
		// Support appID formatted as "corpid" or "corpid:agentid"
		corpID := strings.SplitN(appID, ":", 2)[0]
		u, _ := url.Parse(endpoint)
		q := u.Query()
		q.Set("corpid", corpID)
		q.Set("corpsecret", appSecret)
		u.RawQuery = q.Encode()
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		resp, err := m.httpClient.Do(req)
		res.LatencyMs = time.Since(start).Milliseconds()
		if err != nil {
			res.ErrorCode = "network_error"
			res.Message = "无法连接企业微信接口: " + err.Error()
			m.recordCheck(res)
			return res
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
		var parsed struct {
			ErrCode     int    `json:"errcode"`
			ErrMsg      string `json:"errmsg"`
			AccessToken string `json:"access_token"`
			ExpiresIn   int    `json:"expires_in"`
		}
		_ = json.Unmarshal(body, &parsed)
		if resp.StatusCode == http.StatusOK && parsed.ErrCode == 0 && parsed.AccessToken != "" {
			res.OK = true
			res.TokenExpires = parsed.ExpiresIn
			res.Message = fmt.Sprintf("企业微信凭证鉴权成功（access_token 有效 %ds，耗时 %dms）", parsed.ExpiresIn, res.LatencyMs)
		} else {
			res.ErrorCode = fmt.Sprintf("wecom_%d", parsed.ErrCode)
			msg := strings.TrimSpace(parsed.ErrMsg)
			if msg == "" {
				msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
			}
			res.Message = fmt.Sprintf("企业微信拒绝鉴权（errcode=%d）：%s", parsed.ErrCode, msg)
		}
	}

	m.recordCheck(res)
	return res
}
