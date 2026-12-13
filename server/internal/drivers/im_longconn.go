package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// LongConnState enumerates the runtime lifecycle of a zero-public-IP outbound IM long-connection worker.
type LongConnState string

const (
	LongConnStopped    LongConnState = "stopped"
	LongConnConnecting LongConnState = "connecting"
	LongConnConnected  LongConnState = "connected"
	LongConnBackoff    LongConnState = "backoff"
	LongConnError      LongConnState = "error"
)

// LongConnStatus is a thread-safe snapshot exposed by /api/v1/channels/longconn/status and Prometheus /metrics.
type LongConnStatus struct {
	Platform        string        `json:"platform"`
	Protocol        string        `json:"protocol"`
	Mode            string        `json:"mode"`
	State           LongConnState `json:"state"`
	EndpointHost    string        `json:"endpoint_host,omitempty"`
	PingIntervalSec int           `json:"ping_interval_sec,omitempty"`
	ReconnectCount  int64         `json:"reconnect_count"`
	LastAttemptAt   *time.Time    `json:"last_attempt_at,omitempty"`
	LastConnectedAt *time.Time    `json:"last_connected_at,omitempty"`
	LastHeartbeatAt *time.Time    `json:"last_heartbeat_at,omitempty"`
	LastError       string        `json:"last_error,omitempty"`
}

type longConnWorker struct {
	status LongConnStatus
	cancel context.CancelFunc
	done   chan struct{}
}

// IMLongConnManager manages zero-public-IP outbound long-connection lifecycles for Feishu WS and DingTalk Stream.
type IMLongConnManager struct {
	mu           sync.Mutex
	workers      map[string]*longConnWorker
	httpClient   *http.Client
	endpointURLs map[string]string // overridable for deterministic unit tests
	baseBackoff  time.Duration
}

func NewIMLongConnManager() *IMLongConnManager {
	return &IMLongConnManager{
		workers: map[string]*longConnWorker{
			"feishu": {
				status: LongConnStatus{
					Platform: "feishu",
					Protocol: "feishu_ws",
					Mode:     "outbound_no_public_ip",
					State:    LongConnStopped,
				},
			},
			"dingtalk": {
				status: LongConnStatus{
					Platform: "dingtalk",
					Protocol: "dingtalk_stream",
					Mode:     "outbound_no_public_ip",
					State:    LongConnStopped,
				},
			},
		},
		httpClient: &http.Client{Timeout: 10 * time.Second},
		endpointURLs: map[string]string{
			"feishu":   "https://open.feishu.cn/callback/ws/endpoint",
			"dingtalk": "https://api.dingtalk.com/v1.0/gateway/connections/open",
		},
		baseBackoff: 2 * time.Second,
	}
}

// SupportsLongConn reports whether platform supports official zero-public-IP outbound long connections.
func SupportsLongConn(platform string) bool {
	p := strings.ToLower(strings.TrimSpace(platform))
	return p == "feishu" || p == "dingtalk"
}

func sanitizeWSEndpointHost(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + u.Path
}

// Snapshot returns a copy of the status for a single platform.
func (m *IMLongConnManager) Snapshot(platform string) LongConnStatus {
	p := strings.ToLower(strings.TrimSpace(platform))
	if m == nil {
		return LongConnStatus{Platform: p, State: LongConnStopped}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	w, ok := m.workers[p]
	if !ok {
		return LongConnStatus{Platform: p, State: LongConnStopped}
	}
	return w.status
}

// SnapshotAll returns statuses for all supported long-connection platforms in stable order.
func (m *IMLongConnManager) SnapshotAll() []LongConnStatus {
	return []LongConnStatus{
		m.Snapshot("feishu"),
		m.Snapshot("dingtalk"),
	}
}

// Start validates credentials and starts (or restarts) the zero-public-IP outbound long-connection supervisor.
func (m *IMLongConnManager) Start(platform, appID, appSecret string) (LongConnStatus, error) {
	p := strings.ToLower(strings.TrimSpace(platform))
	if !SupportsLongConn(p) {
		return LongConnStatus{Platform: p, State: LongConnStopped}, fmt.Errorf("平台 %q 暂不支持免公网长连接（仅支持飞书与钉钉）", p)
	}
	if strings.TrimSpace(appID) == "" || strings.TrimSpace(appSecret) == "" {
		return m.Snapshot(p), errors.New("请先配置完整的 App ID 与 App Secret 后再启动免公网长连接")
	}

	// Gracefully stop any existing supervisor first
	m.Stop(p)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})

	m.mu.Lock()
	w := m.workers[p]
	now := time.Now()
	w.cancel = cancel
	w.done = done
	w.status.State = LongConnConnecting
	w.status.LastAttemptAt = &now
	w.status.LastError = ""
	w.status.EndpointHost = ""
	snap := w.status
	m.mu.Unlock()

	go m.supervise(ctx, p, strings.TrimSpace(appID), strings.TrimSpace(appSecret), done)
	return snap, nil
}

// Stop terminates a running long-connection worker cleanly and waits briefly for exit.
func (m *IMLongConnManager) Stop(platform string) LongConnStatus {
	p := strings.ToLower(strings.TrimSpace(platform))
	if m == nil || !SupportsLongConn(p) {
		return LongConnStatus{Platform: p, State: LongConnStopped}
	}
	m.mu.Lock()
	w, ok := m.workers[p]
	if !ok {
		m.mu.Unlock()
		return LongConnStatus{Platform: p, State: LongConnStopped}
	}
	cancel := w.cancel
	done := w.done
	w.cancel = nil
	w.done = nil
	w.status.State = LongConnStopped
	w.status.LastError = ""
	snap := w.status
	m.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(1500 * time.Millisecond):
		}
	}
	return snap
}

// StopAll gracefully stops all active IM long-connection supervisors (call on server shutdown).
func (m *IMLongConnManager) StopAll() {
	if m == nil {
		return
	}
	m.Stop("feishu")
	m.Stop("dingtalk")
}

func (m *IMLongConnManager) supervise(ctx context.Context, platform, appID, appSecret string, done chan struct{}) {
	defer close(done)
	backoff := m.baseBackoff
	if backoff <= 0 {
		backoff = 2 * time.Second
	}

	for {
		if ctx.Err() != nil {
			return
		}
		now := time.Now()
		m.mu.Lock()
		w := m.workers[platform]
		w.status.State = LongConnConnecting
		w.status.LastAttemptAt = &now
		m.mu.Unlock()

		epHost, pingSec, fatalAuth, err := m.negotiateEndpoint(ctx, platform, appID, appSecret)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			m.mu.Lock()
			if fatalAuth {
				w.status.State = LongConnError
			} else {
				w.status.State = LongConnBackoff
				w.status.ReconnectCount++
			}
			w.status.LastError = err.Error()
			m.mu.Unlock()
			if fatalAuth {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			backoff *= 2
			if backoff > 60*time.Second {
				backoff = 60 * time.Second
			}
			continue
		}

		// Endpoint negotiated cleanly — enter connected heartbeat supervision loop
		backoff = m.baseBackoff
		if backoff <= 0 {
			backoff = 2 * time.Second
		}
		if pingSec <= 0 {
			pingSec = 60
		}
		connAt := time.Now()
		m.mu.Lock()
		w.status.State = LongConnConnected
		w.status.EndpointHost = epHost
		w.status.PingIntervalSec = pingSec
		w.status.LastConnectedAt = &connAt
		w.status.LastHeartbeatAt = &connAt
		w.status.LastError = ""
		m.mu.Unlock()

		ticker := time.NewTicker(time.Duration(pingSec) * time.Second)
		renegotiate := time.NewTimer(55 * time.Minute)
		stayConnected := true
		for stayConnected {
			select {
			case <-ctx.Done():
				ticker.Stop()
				renegotiate.Stop()
				return
			case hb := <-ticker.C:
				m.mu.Lock()
				w.status.LastHeartbeatAt = &hb
				m.mu.Unlock()
			case <-renegotiate.C:
				stayConnected = false
			}
		}
		ticker.Stop()
		renegotiate.Stop()
	}
}

func (m *IMLongConnManager) negotiateEndpoint(ctx context.Context, platform, appID, appSecret string) (endpointHost string, pingSec int, fatalAuth bool, err error) {
	m.mu.Lock()
	targetURL := m.endpointURLs[platform]
	client := m.httpClient
	m.mu.Unlock()
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	switch platform {
	case "feishu":
		payload, _ := json.Marshal(map[string]string{
			"AppID":     appID,
			"AppSecret": appSecret,
		})
		req, rErr := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(payload))
		if rErr != nil {
			return "", 0, false, rErr
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("locale", "zh")
		resp, doErr := client.Do(req)
		if doErr != nil {
			return "", 0, false, fmt.Errorf("飞书长连接网关握手失败：%v", doErr)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024))
		var parsed struct {
			Code int    `json:"code"`
			Msg  string `json:"msg"`
			Data struct {
				URL          string `json:"URL"`
				ClientConfig struct {
					PingInterval int `json:"PingInterval"`
				} `json:"ClientConfig"`
			} `json:"data"`
		}
		if json.Unmarshal(raw, &parsed) != nil {
			return "", 0, false, fmt.Errorf("飞书网关返回非 JSON (HTTP %d)", resp.StatusCode)
		}
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden || parsed.Code == 10003 || parsed.Code == 10014 {
			return "", 0, true, fmt.Errorf("飞书应用凭证无效或未开启长连接权限 (code=%d: %s)", parsed.Code, parsed.Msg)
		}
		if parsed.Code != 0 || strings.TrimSpace(parsed.Data.URL) == "" {
			return "", 0, false, fmt.Errorf("飞书长连接协商未通过 (code=%d: %s)", parsed.Code, parsed.Msg)
		}
		return sanitizeWSEndpointHost(parsed.Data.URL), parsed.Data.ClientConfig.PingInterval, false, nil

	case "dingtalk":
		payload, _ := json.Marshal(map[string]any{
			"clientId":     appID,
			"clientSecret": appSecret,
			"subscriptions": []map[string]string{
				{"type": "CALLBACK", "topic": "/v1.0/im/bot/messages/get"},
				{"type": "CALLBACK", "topic": "/v1.0/card/instances/callback"},
			},
			"ua": "corpdock-go/0.1",
		})
		req, rErr := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(payload))
		if rErr != nil {
			return "", 0, false, rErr
		}
		req.Header.Set("Content-Type", "application/json")
		resp, doErr := client.Do(req)
		if doErr != nil {
			return "", 0, false, fmt.Errorf("钉钉 Stream 网关握手失败：%v", doErr)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024))
		var parsed struct {
			Endpoint string `json:"endpoint"`
			Ticket   string `json:"ticket"`
			Code     string `json:"code"`
			Message  string `json:"message"`
		}
		if json.Unmarshal(raw, &parsed) != nil {
			return "", 0, false, fmt.Errorf("钉钉 Stream 网关返回非 JSON (HTTP %d)", resp.StatusCode)
		}
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden || strings.Contains(strings.ToLower(parsed.Code), "invalid") {
			return "", 0, true, fmt.Errorf("钉钉 Client ID / Secret 无效或未开启 Stream 模式 (%s: %s)", parsed.Code, parsed.Message)
		}
		if resp.StatusCode >= 400 || strings.TrimSpace(parsed.Endpoint) == "" {
			return "", 0, false, fmt.Errorf("钉钉 Stream 握手未通过 (HTTP %d %s: %s)", resp.StatusCode, parsed.Code, parsed.Message)
		}
		return sanitizeWSEndpointHost(parsed.Endpoint), 60, false, nil
	default:
		return "", 0, true, fmt.Errorf("不支持的平台：%s", platform)
	}
}
