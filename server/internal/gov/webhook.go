package gov

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// WebhookTarget aligns with WorkBuddy Enterprise's Automation Webhook spec.
type WebhookTarget struct {
	Name    string            `json:"name,omitempty"`
	Enabled *bool             `json:"enabled,omitempty"`
	ID      string            `json:"target_id,omitempty"`
	Type    string            `json:"type"` // webhook
	URL     string            `json:"url"`
	Secret  string            `json:"secret,omitempty"` // plaintext when sending, encrypted in DB
	Events  []string          `json:"events,omitempty"` // success | failed | timeout (empty = all)
	Headers map[string]string `json:"headers,omitempty"`
}

type WebhookPayload struct {
	Event      string `json:"event"` // task_success | task_failed | task_timeout
	TaskID     string `json:"taskId"`
	TaskName   string `json:"taskName"`
	RunID      string `json:"logId"`
	Status     string `json:"status"` // success | failed | timeout
	Result     string `json:"result,omitempty"`
	ErrorMsg   string `json:"errorMsg,omitempty"`
	DurationMs int64  `json:"durationMs"`
	Timestamp  int64  `json:"timestamp"`
}

type WebhookDeliveryResult struct {
	TargetName string `json:"target_name,omitempty"`
	URL        string `json:"url"`
	Status     string `json:"status"` // success | failed | skipped
	HTTPStatus int    `json:"http_status,omitempty"`
	Error      string `json:"error,omitempty"`
}

// ComputeWebhookSignature calculates lowercase hex HMAC-SHA256 over the raw JSON body bytes.
func ComputeWebhookSignature(secret string, rawBody []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(rawBody)
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifyWebhookSignature performs constant-time HMAC-SHA256 signature verification.
func VerifyWebhookSignature(secret string, rawBody []byte, sig string) bool {
	expected := ComputeWebhookSignature(secret, rawBody)
	return hmac.Equal([]byte(strings.ToLower(strings.TrimSpace(sig))), []byte(expected))
}

func targetSubscribes(events []string, status string) bool {
	if len(events) == 0 {
		return true
	}
	want := strings.ToLower(strings.TrimSpace(status))
	for _, ev := range events {
		event := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(ev)), "task.")
		if event == "completed" {
			event = "success"
		}
		if event == want {
			return true
		}
	}
	return false
}

// DeliverAutomationWebhooks dispatches signed webhook notifications to all subscribed targets with SSRF protection.
// Returns aggregate status ("success" | "partial" | "failed" | "skipped") and per-target results.
func DeliverAutomationWebhooks(ctx context.Context, targets []WebhookTarget, payload WebhookPayload, allowPrivate bool) (string, []WebhookDeliveryResult) {
	if len(targets) == 0 {
		return "skipped", nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	rawBody, _ := json.Marshal(payload)
	client := security.NewSafeHTTPClient(10*time.Second, allowPrivate)
	defer client.CloseIdleConnections()
	// Never forward a signed payload or custom headers to a redirect target.
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	results := make([]WebhookDeliveryResult, 0, len(targets))
	okCnt, failCnt := 0, 0

	for _, t := range targets {
		results = append(results, WebhookDeliveryResult{TargetName: t.Name, URL: AutomationWebhookDisplayURL(t.URL), Status: "failed"})
		detail := &results[len(results)-1]
		if (t.Enabled != nil && !*t.Enabled) || strings.TrimSpace(t.URL) == "" || !targetSubscribes(t.Events, payload.Status) {
			detail.Status = "skipped"
			continue
		}
		if err := security.ValidateExternalURL(ctx, t.URL, allowPrivate); err != nil {
			failCnt++
			detail.Error = "地址未通过安全校验"
			continue
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.URL, bytes.NewReader(rawBody))
		if err != nil {
			failCnt++
			detail.Error = "无法构造通知请求"
			continue
		}
		for k, v := range t.Headers {
			req.Header.Set(k, v)
		}
		// Platform-controlled headers cannot be overridden (WorkBuddy spec)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "automation-scheduler/1.0")
		req.Header.Del("X-Webhook-Signature")
		if strings.TrimSpace(t.Secret) != "" {
			req.Header.Set("X-Webhook-Signature", ComputeWebhookSignature(t.Secret, rawBody))
		}

		resp, err := client.Do(req)
		if err != nil {
			failCnt++
			detail.Error = "通知请求失败或超时"
			continue
		}
		_ = resp.Body.Close()
		detail.HTTPStatus = resp.StatusCode
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			okCnt++
			detail.Status = "success"
		} else {
			failCnt++
			detail.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
	}

	switch {
	case okCnt == 0 && failCnt == 0:
		return "skipped", results
	case failCnt == 0:
		return "success", results
	case okCnt == 0:
		return "failed", results
	default:
		return "partial", results
	}
}

// Keep signed URLs, secret headers and HMAC keys together in the existing
// encrypted vault format. Legacy plaintext arrays remain readable on upgrade.
func EncodeAutomationTargets(v *crypto.Vault, targets []WebhookTarget) (json.RawMessage, error) {
	if len(targets) == 0 {
		return json.RawMessage("[]"), nil
	}
	raw, err := json.Marshal(targets)
	if err != nil {
		return nil, err
	}
	return sealAutomationTargets(v, raw)
}

func sealAutomationTargets(v *crypto.Vault, raw []byte) (json.RawMessage, error) {
	if v == nil {
		return nil, errors.New("Webhook vault unavailable")
	}
	encrypted, err := v.Encrypt(string(raw))
	if err != nil {
		return nil, err
	}
	return json.Marshal(map[string]string{"encrypted": encrypted})
}

func DecodeAutomationTargets(v *crypto.Vault, raw json.RawMessage) ([]WebhookTarget, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return nil, nil
	}
	if raw[0] == '{' {
		var envelope struct {
			Encrypted string `json:"encrypted"`
		}
		if err := json.Unmarshal(raw, &envelope); err != nil || envelope.Encrypted == "" || v == nil {
			return nil, errors.New("Webhook vault unavailable")
		}
		decoded, err := v.Decrypt(envelope.Encrypted)
		if err != nil {
			return nil, err
		}
		raw = []byte(decoded)
	}
	var targets []WebhookTarget
	if err := json.Unmarshal(raw, &targets); err != nil {
		return nil, err
	}
	for i := range targets {
		if targets[i].ID == "" {
			targets[i].ID = fmt.Sprintf("legacy-%d", i+1)
		}
	}
	return targets, nil
}

func AutomationWebhookDisplayURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return "********"
	}
	if u.Scheme == "im" {
		return "im://" + u.Host
	}
	return u.Scheme + "://" + u.Host + "/********"
}
