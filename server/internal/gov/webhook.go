package gov

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// WebhookTarget aligns with WorkBuddy Enterprise's Automation Webhook spec.
type WebhookTarget struct {
	Type    string            `json:"type"`              // webhook
	URL     string            `json:"url"`
	Secret  string            `json:"secret,omitempty"`  // plaintext when sending, encrypted in DB
	Events  []string          `json:"events,omitempty"`  // success | failed | timeout (empty = all)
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
		if strings.ToLower(strings.TrimSpace(ev)) == want {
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
	rawBody, _ := json.Marshal(payload)
	client := security.NewSafeHTTPClient(10*time.Second, allowPrivate)

	results := make([]WebhookDeliveryResult, 0, len(targets))
	okCnt, failCnt, skipCnt := 0, 0, 0

	for _, t := range targets {
		if strings.TrimSpace(t.URL) == "" || !targetSubscribes(t.Events, payload.Status) {
			skipCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "skipped"})
			continue
		}
		if err := security.ValidateExternalURL(ctx, t.URL, allowPrivate); err != nil {
			failCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "failed", Error: err.Error()})
			continue
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.URL, bytes.NewReader(rawBody))
		if err != nil {
			failCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "failed", Error: err.Error()})
			continue
		}
		for k, v := range t.Headers {
			req.Header.Set(k, v)
		}
		// Platform-controlled headers cannot be overridden (WorkBuddy spec)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "automation-scheduler/1.0")
		if strings.TrimSpace(t.Secret) != "" {
			req.Header.Set("X-Webhook-Signature", ComputeWebhookSignature(t.Secret, rawBody))
		}

		resp, err := client.Do(req)
		if err != nil {
			failCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "failed", Error: err.Error()})
			continue
		}
		_ = resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			okCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "success", HTTPStatus: resp.StatusCode})
		} else {
			failCnt++
			results = append(results, WebhookDeliveryResult{URL: t.URL, Status: "failed", HTTPStatus: resp.StatusCode, Error: fmt.Sprintf("HTTP %d", resp.StatusCode)})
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
