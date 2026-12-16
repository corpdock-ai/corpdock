package gov

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// IMOutboundMessage represents a structured notification card pushed to Feishu, DingTalk, or WeCom group robots.
type IMOutboundMessage struct {
	Title        string   `json:"title"`
	MarkdownBody string   `json:"markdown_body"`
	Status       string   `json:"status"` // success | failed | warning | info
	MetaLines    []string `json:"meta_lines,omitempty"`
	Source       string   `json:"source,omitempty"` // automation | approval | test
}

// IMOutboundResult captures platform-verified delivery details (including platform business errcode checks).
type IMOutboundResult struct {
	Platform   string `json:"platform"`
	OK         bool   `json:"ok"`
	Status     string `json:"status"` // success | failed | skipped
	HTTPStatus int    `json:"http_status,omitempty"`
	LatencyMs  int64  `json:"latency_ms"`
	ErrorCode  string `json:"error_code,omitempty"`
	Message    string `json:"message"`
}

// SignFeishuWebhook computes the official Feishu Custom Bot HMAC-SHA256 signature:
// key = "{timestamp}\n{secret}", message = "", output = base64(HMAC-SHA256(key, "")).
func SignFeishuWebhook(timestampSec int64, secret string) string {
	stringToSign := fmt.Sprintf("%d\n%s", timestampSec, secret)
	h := hmac.New(sha256.New, []byte(stringToSign))
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

// SignDingTalkWebhook computes the official DingTalk Group Robot HMAC-SHA256 signature:
// key = secret, message = "{timestampMs}\n{secret}", output = base64(HMAC-SHA256(secret, msg)).
func SignDingTalkWebhook(timestampMs int64, secret string) string {
	stringToSign := fmt.Sprintf("%d\n%s", timestampMs, secret)
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(stringToSign))
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

// AppendDingTalkSignature appends &timestamp=...&sign=... query parameters to a DingTalk robot webhook URL.
func AppendDingTalkSignature(rawURL string, timestampMs int64, secret string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return "", err
	}
	q := u.Query()
	q.Set("timestamp", strconv.FormatInt(timestampMs, 10))
	q.Set("sign", SignDingTalkWebhook(timestampMs, secret))
	u.RawQuery = q.Encode()
	return u.String(), nil
}

// BuildIMBotPayload builds the platform-native webhook JSON payload for Feishu / DingTalk / WeCom.
func BuildIMBotPayload(platform string, msg IMOutboundMessage, now time.Time, signSecret string) ([]byte, error) {
	plat := strings.ToLower(strings.TrimSpace(platform))
	title := strings.TrimSpace(msg.Title)
	if title == "" {
		title = "CorpDock 企坞企业通知"
	}
	body := strings.TrimSpace(msg.MarkdownBody)
	if r := []rune(body); len(r) > 2800 {
		body = string(r[:2800]) + "\n\n...（内容已自动截断，完整结果请登录企坞工作台查看）"
	}
	metaNote := strings.Join(msg.MetaLines, " · ")

	switch plat {
	case "feishu":
		template := "green"
		switch strings.ToLower(msg.Status) {
		case "failed", "error":
			template = "red"
		case "warning", "pending", "timeout":
			template = "orange"
		case "info":
			template = "blue"
		}
		elements := []any{
			map[string]any{
				"tag":     "markdown",
				"content": body,
			},
		}
		if metaNote != "" {
			elements = append(elements, map[string]any{
				"tag": "note",
				"elements": []any{
					map[string]any{"tag": "plain_text", "content": metaNote},
				},
			})
		}
		payload := map[string]any{
			"msg_type": "interactive",
			"card": map[string]any{
				"config": map[string]any{"wide_screen_mode": true},
				"header": map[string]any{
					"template": template,
					"title":    map[string]any{"tag": "plain_text", "content": title},
				},
				"elements": elements,
			},
		}
		if strings.TrimSpace(signSecret) != "" {
			ts := now.Unix()
			payload["timestamp"] = strconv.FormatInt(ts, 10)
			payload["sign"] = SignFeishuWebhook(ts, strings.TrimSpace(signSecret))
		}
		return json.Marshal(payload)

	case "dingtalk":
		var sb strings.Builder
		sb.WriteString("### ")
		sb.WriteString(title)
		sb.WriteString("\n\n")
		sb.WriteString(body)
		if metaNote != "" {
			sb.WriteString("\n\n> ")
			sb.WriteString(metaNote)
		}
		payload := map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]any{
				"title": title,
				"text":  sb.String(),
			},
		}
		return json.Marshal(payload)

	case "wecom":
		color := "info"
		switch strings.ToLower(msg.Status) {
		case "failed", "error", "warning", "pending", "timeout":
			color = "warning"
		}
		var sb strings.Builder
		sb.WriteString(fmt.Sprintf("## <font color=\"%s\">%s</font>\n", color, title))
		sb.WriteString(body)
		if metaNote != "" {
			sb.WriteString("\n\n> <font color=\"comment\">")
			sb.WriteString(metaNote)
			sb.WriteString("</font>")
		}
		payload := map[string]any{
			"msgtype": "markdown",
			"markdown": map[string]any{
				"content": sb.String(),
			},
		}
		return json.Marshal(payload)

	default:
		return nil, fmt.Errorf("unsupported IM platform: %s", platform)
	}
}

// MaskWebhookURL hides webhook secret keys/tokens in URLs before displaying in admin UI or audit logs.
func MaskWebhookURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		if len(raw) <= 12 {
			return "****"
		}
		return raw[:6] + "****" + raw[len(raw)-4:]
	}
	// Mask path token (e.g. Feishu /open-apis/bot/v2/hook/<uuid>)
	pathParts := strings.Split(u.Path, "/")
	for i, part := range pathParts {
		if len(part) >= 16 {
			pathParts[i] = part[:4] + "****" + part[len(part)-4:]
		}
	}
	u.Path = strings.Join(pathParts, "/")
	// Mask query secret params (access_token, key, sign)
	q := u.Query()
	for _, k := range []string{"access_token", "key", "sign", "token"} {
		if val := q.Get(k); val != "" {
			if len(val) > 8 {
				q.Set(k, val[:4]+"****"+val[len(val)-4:])
			} else {
				q.Set(k, "****")
			}
		}
	}
	u.RawQuery = q.Encode()
	return strings.ReplaceAll(u.String(), "%2A", "*")
}

// DeliverIMWebhook sends a native card/markdown message to a Feishu, DingTalk, or WeCom custom robot webhook
// with SSRF validation and strict platform errcode verification.
func DeliverIMWebhook(ctx context.Context, platform, webhookURL, signSecret string, msg IMOutboundMessage, allowPrivate bool) IMOutboundResult {
	plat := strings.ToLower(strings.TrimSpace(platform))
	webhookURL = strings.TrimSpace(webhookURL)
	signSecret = strings.TrimSpace(signSecret)

	if webhookURL == "" {
		return IMOutboundResult{
			Platform:  plat,
			OK:        false,
			Status:    "skipped",
			ErrorCode: "missing_webhook_url",
			Message:   fmt.Sprintf("尚未配置 %s 群机器人 Webhook 地址", plat),
		}
	}
	if err := security.ValidateExternalURL(ctx, webhookURL, allowPrivate); err != nil {
		return IMOutboundResult{
			Platform:  plat,
			OK:        false,
			Status:    "failed",
			ErrorCode: "ssrf_blocked",
			Message:   "Webhook 地址未通过 SSRF 安全校验: " + err.Error(),
		}
	}

	now := time.Now()
	targetURL := webhookURL
	if plat == "dingtalk" && signSecret != "" {
		signed, err := AppendDingTalkSignature(webhookURL, now.UnixMilli(), signSecret)
		if err != nil {
			return IMOutboundResult{Platform: plat, OK: false, Status: "failed", ErrorCode: "invalid_url", Message: err.Error()}
		}
		targetURL = signed
	}

	bodyBytes, err := BuildIMBotPayload(plat, msg, now, signSecret)
	if err != nil {
		return IMOutboundResult{Platform: plat, OK: false, Status: "failed", ErrorCode: "build_payload_error", Message: err.Error()}
	}

	start := time.Now()
	client := security.NewSafeHTTPClient(10*time.Second, allowPrivate)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return IMOutboundResult{Platform: plat, OK: false, Status: "failed", ErrorCode: "request_error", Message: err.Error()}
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	req.Header.Set("User-Agent", "corpdock-im-outbound/0.1.18")

	resp, err := client.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return IMOutboundResult{
			Platform:  plat,
			OK:        false,
			Status:    "failed",
			LatencyMs: latency,
			ErrorCode: "network_error",
			Message:   "推送请求失败: " + err.Error(),
		}
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))

	res := IMOutboundResult{
		Platform:   plat,
		HTTPStatus: resp.StatusCode,
		LatencyMs:  latency,
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		res.Status = "failed"
		res.ErrorCode = fmt.Sprintf("http_%d", resp.StatusCode)
		res.Message = fmt.Sprintf("群机器人接口返回 HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
		return res
	}

	// Verify platform business response codes (Feishu/DingTalk/WeCom often return HTTP 200 with non-zero errcode)
	var apiResp struct {
		Code       *int   `json:"code"`
		StatusCode *int   `json:"StatusCode"`
		ErrCode    *int   `json:"errcode"`
		Msg        string `json:"msg"`
		StatusMsg  string `json:"StatusMessage"`
		ErrMsg     string `json:"errmsg"`
	}
	_ = json.Unmarshal(respBody, &apiResp)

	bizCode := 0
	bizMsg := ""
	switch plat {
	case "feishu":
		if apiResp.Code != nil && *apiResp.Code != 0 {
			bizCode = *apiResp.Code
			bizMsg = apiResp.Msg
		} else if apiResp.StatusCode != nil && *apiResp.StatusCode != 0 {
			bizCode = *apiResp.StatusCode
			bizMsg = apiResp.StatusMsg
		}
	case "dingtalk", "wecom":
		if apiResp.ErrCode != nil && *apiResp.ErrCode != 0 {
			bizCode = *apiResp.ErrCode
			bizMsg = apiResp.ErrMsg
		}
	}

	if bizCode != 0 {
		res.OK = false
		res.Status = "failed"
		res.ErrorCode = fmt.Sprintf("%s_%d", plat, bizCode)
		res.Message = fmt.Sprintf("平台拒绝推送（code=%d）：%s", bizCode, strings.TrimSpace(bizMsg))
		return res
	}

	res.OK = true
	res.Status = "success"
	res.Message = fmt.Sprintf("卡片推送成功（HTTP %d，耗时 %dms）", resp.StatusCode, latency)
	return res
}

// BroadcastIMNotification pushes a structured alert/approval card concurrently to every IM channel
// (Feishu / DingTalk / WeCom) that has an encrypted outbound group robot webhook configured.
func BroadcastIMNotification(ctx context.Context, store *db.Store, vault *crypto.Vault, msg IMOutboundMessage) []IMOutboundResult {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[im_outbound] panic recovered in BroadcastIMNotification: %v", r)
		}
	}()
	if store == nil || store.Pool == nil {
		return nil
	}
	qCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	rows, err := store.Pool.Query(qCtx, `
		SELECT platform, COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
		FROM channel_configs
		WHERE COALESCE(outbound_webhook_enc,'') <> ''
	`)
	if err != nil {
		return nil
	}
	defer rows.Close()

	type target struct {
		plat string
		url  string
		sign string
	}
	var targets []target
	for rows.Next() {
		var plat, encURL, encSign string
		if rows.Scan(&plat, &encURL, &encSign) != nil || strings.TrimSpace(encURL) == "" {
			continue
		}
		decURL := strings.TrimSpace(encURL)
		decSign := strings.TrimSpace(encSign)
		if vault != nil {
			if d, err := vault.Decrypt(encURL); err == nil {
				decURL = strings.TrimSpace(d)
			}
			if encSign != "" {
				if d, err := vault.Decrypt(encSign); err == nil {
					decSign = strings.TrimSpace(d)
				}
			}
		}
		if decURL != "" {
			targets = append(targets, target{plat: plat, url: decURL, sign: decSign})
		}
	}
	if len(targets) == 0 {
		return nil
	}
	results := make([]IMOutboundResult, len(targets))
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		go func(idx int, tgt target) {
			defer wg.Done()
			defer func() {
				if r := recover(); r != nil {
					log.Printf("[im_outbound] panic recovered delivering to %s: %v", tgt.plat, r)
				}
			}()
			results[idx] = DeliverIMWebhook(qCtx, tgt.plat, tgt.url, tgt.sign, msg, false)
		}(i, t)
	}
	wg.Wait()
	return results
}

// DeliverIMNotificationToPlatform sends an outbound card strictly to the single specified IM platform
// (e.g. async replies for Feishu only go to Feishu, never leaking across DingTalk/WeCom groups).
func DeliverIMNotificationToPlatform(ctx context.Context, store *db.Store, vault *crypto.Vault, platform string, msg IMOutboundMessage) *IMOutboundResult {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[im_outbound] panic recovered in DeliverIMNotificationToPlatform(%s): %v", platform, r)
		}
	}()
	if store == nil || store.Pool == nil {
		return nil
	}
	plat := strings.ToLower(strings.TrimSpace(platform))
	if plat == "" {
		return nil
	}
	qCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	var encURL, encSign string
	err := store.Pool.QueryRow(qCtx, `
		SELECT COALESCE(outbound_webhook_enc,''), COALESCE(outbound_sign_enc,'')
		FROM channel_configs
		WHERE platform=$1 AND COALESCE(outbound_webhook_enc,'') <> ''
	`, plat).Scan(&encURL, &encSign)
	if err != nil || strings.TrimSpace(encURL) == "" {
		return nil
	}
	decURL := strings.TrimSpace(encURL)
	decSign := strings.TrimSpace(encSign)
	if vault != nil {
		if d, err := vault.Decrypt(encURL); err == nil {
			decURL = strings.TrimSpace(d)
		}
		if encSign != "" {
			if d, err := vault.Decrypt(encSign); err == nil {
				decSign = strings.TrimSpace(d)
			}
		}
	}
	if decURL == "" {
		return nil
	}
	res := DeliverIMWebhook(qCtx, plat, decURL, decSign, msg, false)
	return &res
}
