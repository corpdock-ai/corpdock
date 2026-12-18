package drivers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// IMIncomingMessage normalizes events from Feishu, DingTalk, and WeCom into one unified envelope.
type IMIncomingMessage struct {
	Platform       string `json:"platform"` // feishu | dingtalk | wecom
	EventType      string `json:"event_type"`
	ExternalUserID string `json:"external_user_id"`
	ChatID         string `json:"chat_id"`
	ChatType       string `json:"chat_type"` // p2p | group
	MessageID      string `json:"message_id"`
	Text           string `json:"text"`
	Challenge      string `json:"challenge,omitempty"`
	IsCardAction   bool   `json:"is_card_action,omitempty"`
	ApprovalID     string `json:"approval_id,omitempty"`
	Approved       bool   `json:"approved,omitempty"`
}

var feishuMentionRe = regexp.MustCompile(`@_user_\d+\s*`)
var genericAtMentionRe = regexp.MustCompile(`^@[^\s]+\s+`)

func cleanIMText(s string) string {
	s = feishuMentionRe.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	s = genericAtMentionRe.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

// ParsePlatformWebhook normalizes Feishu (v2 JSON + url_verification + card.action), DingTalk (Stream/Robot JSON),
// and WeCom (JSON AIBot + classic XML + template_card_event) into IMIncomingMessage.
func ParsePlatformWebhook(platform string, raw []byte) (*IMIncomingMessage, error) {
	plat := strings.ToLower(strings.TrimSpace(platform))
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, errors.New("empty webhook payload")
	}

	switch plat {
	case "feishu":
		return parseFeishuWebhook(trimmed)
	case "dingtalk":
		return parseDingTalkWebhook(trimmed)
	case "wecom":
		return parseWeComWebhook(trimmed)
	default:
		return nil, fmt.Errorf("unsupported IM platform: %s", platform)
	}
}

func parseFeishuWebhook(raw []byte) (*IMIncomingMessage, error) {
	var body struct {
		Type      string `json:"type"`
		Challenge string `json:"challenge"`
		Header    struct {
			EventType string `json:"event_type"`
			EventID   string `json:"event_id"`
		} `json:"header"`
		Event struct {
			Sender struct {
				SenderID struct {
					OpenID string `json:"open_id"`
					UserID string `json:"user_id"`
				} `json:"sender_id"`
			} `json:"sender"`
			Operator struct {
				OpenID string `json:"open_id"`
				UserID string `json:"user_id"`
			} `json:"operator"`
			Message struct {
				MessageID string `json:"message_id"`
				ChatID    string `json:"chat_id"`
				ChatType  string `json:"chat_type"`
				Content   string `json:"content"`
			} `json:"message"`
			Action struct {
				Value map[string]any `json:"value"`
			} `json:"action"`
		} `json:"event"`
		// Legacy / simplified card action or simulator payload
		Action struct {
			Value map[string]any `json:"value"`
		} `json:"action"`
		OpenID string `json:"open_id"`
		Text   string `json:"text"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, fmt.Errorf("invalid feishu json: %w", err)
	}
	if body.Type == "url_verification" && body.Challenge != "" {
		return &IMIncomingMessage{Platform: "feishu", EventType: "url_verification", Challenge: body.Challenge}, nil
	}

	// Interactive card approval callback
	actionVal := body.Event.Action.Value
	if len(actionVal) == 0 {
		actionVal = body.Action.Value
	}
	if len(actionVal) > 0 {
		if aid, ok := actionVal["approval_id"].(string); ok && aid != "" {
			approved, _ := actionVal["approved"].(bool)
			if s, ok := actionVal["action"].(string); ok && strings.EqualFold(s, "approve") {
				approved = true
			}
			extUID := firstNonEmptyStr(body.Event.Operator.OpenID, body.Event.Operator.UserID, body.OpenID)
			msgID := firstNonEmptyStr(body.Header.EventID, body.Event.Message.MessageID)
			if msgID == "" {
				msgID = fmt.Sprintf("card:feishu:%s:%t:%s", aid, approved, extUID)
			}
			return &IMIncomingMessage{
				Platform:       "feishu",
				EventType:      "card.action.trigger",
				ExternalUserID: extUID,
				MessageID:      msgID,
				IsCardAction:   true,
				ApprovalID:     aid,
				Approved:       approved,
			}, nil
		}
	}

	extUID := firstNonEmptyStr(body.Event.Sender.SenderID.OpenID, body.Event.Sender.SenderID.UserID, body.OpenID)
	text := body.Text
	if body.Event.Message.Content != "" {
		var contentObj struct {
			Text string `json:"text"`
		}
		if json.Unmarshal([]byte(body.Event.Message.Content), &contentObj) == nil && contentObj.Text != "" {
			text = contentObj.Text
		} else {
			text = body.Event.Message.Content
		}
	}
	return &IMIncomingMessage{
		Platform:       "feishu",
		EventType:      firstNonEmptyStr(body.Header.EventType, "im.message.receive_v1"),
		ExternalUserID: extUID,
		ChatID:         firstNonEmptyStr(body.Event.Message.ChatID, "oc_feishu_direct"),
		ChatType:       firstNonEmptyStr(body.Event.Message.ChatType, "p2p"),
		MessageID:      firstNonEmptyStr(body.Event.Message.MessageID, body.Header.EventID),
		Text:           cleanIMText(text),
	}, nil
}

func parseDingTalkWebhook(raw []byte) (*IMIncomingMessage, error) {
	var body struct {
		MsgID            string `json:"msgId"`
		ConversationID   string `json:"conversationId"`
		ConversationType string `json:"conversationType"` // "1"=p2p, "2"=group
		SenderStaffID    string `json:"senderStaffId"`
		SenderID         string `json:"senderId"`
		Text             struct {
			Content string `json:"content"`
		} `json:"text"`
		Content    string `json:"content"`
		ApprovalID string `json:"approval_id"`
		Approved   bool   `json:"approved"`
		ActionKey  string `json:"action_key"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, fmt.Errorf("invalid dingtalk json: %w", err)
	}
	extUID := firstNonEmptyStr(body.SenderStaffID, body.SenderID)
	if body.ApprovalID != "" {
		approved := body.Approved || strings.EqualFold(body.ActionKey, "approve")
		msgID := strings.TrimSpace(body.MsgID)
		if msgID == "" {
			msgID = fmt.Sprintf("card:dingtalk:%s:%t:%s", body.ApprovalID, approved, extUID)
		}
		return &IMIncomingMessage{
			Platform:       "dingtalk",
			EventType:      "card.callback",
			ExternalUserID: extUID,
			ChatID:         firstNonEmptyStr(body.ConversationID, "cid_dingtalk"),
			MessageID:      msgID,
			IsCardAction:   true,
			ApprovalID:     body.ApprovalID,
			Approved:       approved,
		}, nil
	}
	chatType := "p2p"
	if body.ConversationType == "2" {
		chatType = "group"
	}
	return &IMIncomingMessage{
		Platform:       "dingtalk",
		EventType:      "stream.message",
		ExternalUserID: extUID,
		ChatID:         firstNonEmptyStr(body.ConversationID, "cid_dingtalk"),
		ChatType:       chatType,
		MessageID:      body.MsgID,
		Text:           cleanIMText(firstNonEmptyStr(body.Text.Content, body.Content)),
	}, nil
}

func parseWeComWebhook(raw []byte) (*IMIncomingMessage, error) {
	// Support classic WeCom XML callback
	if bytes.HasPrefix(raw, []byte("<")) {
		var x struct {
			FromUserName string `xml:"FromUserName"`
			MsgType      string `xml:"MsgType"`
			Event        string `xml:"Event"`
			EventKey     string `xml:"EventKey"`
			TaskID       string `xml:"TaskId"`
			Content      string `xml:"Content"`
			MsgID        string `xml:"MsgId"`
			ChatID       string `xml:"ChatId"`
		}
		if err := xml.Unmarshal(raw, &x); err != nil {
			return nil, fmt.Errorf("invalid wecom xml: %w", err)
		}
		if x.Event == "template_card_event" && (strings.HasPrefix(x.EventKey, "approve:") || strings.HasPrefix(x.EventKey, "reject:")) {
			approved := strings.HasPrefix(x.EventKey, "approve:")
			aid := strings.TrimPrefix(strings.TrimPrefix(x.EventKey, "approve:"), "reject:")
			msgID := firstNonEmptyStr(x.MsgID, x.TaskID)
			if msgID == "" {
				msgID = fmt.Sprintf("card:wecom:%s:%t:%s", aid, approved, x.FromUserName)
			}
			return &IMIncomingMessage{
				Platform:       "wecom",
				EventType:      "template_card_event",
				ExternalUserID: x.FromUserName,
				MessageID:      msgID,
				IsCardAction:   true,
				ApprovalID:     aid,
				Approved:       approved,
			}, nil
		}
		chatType := "p2p"
		if x.ChatID != "" {
			chatType = "group"
		}
		return &IMIncomingMessage{
			Platform:       "wecom",
			EventType:      firstNonEmptyStr(x.MsgType, "text"),
			ExternalUserID: x.FromUserName,
			ChatID:         firstNonEmptyStr(x.ChatID, x.FromUserName),
			ChatType:       chatType,
			MessageID:      x.MsgID,
			Text:           cleanIMText(x.Content),
		}, nil
	}

	// Support modern WeCom AIBot JSON payload
	var body struct {
		MsgID    string `json:"msgid"`
		ChatID   string `json:"chatid"`
		ChatType string `json:"chattype"`
		From     struct {
			UserID string `json:"userid"`
		} `json:"from"`
		FromUserName string `json:"FromUserName"`
		Text         struct {
			Content string `json:"content"`
		} `json:"text"`
		Content    string `json:"content"`
		ApprovalID string `json:"approval_id"`
		Approved   bool   `json:"approved"`
		EventKey   string `json:"event_key"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, fmt.Errorf("invalid wecom json: %w", err)
	}
	extUID := firstNonEmptyStr(body.From.UserID, body.FromUserName)
	if body.ApprovalID != "" || strings.HasPrefix(body.EventKey, "approve:") || strings.HasPrefix(body.EventKey, "reject:") {
		aid := body.ApprovalID
		approved := body.Approved
		if aid == "" {
			approved = strings.HasPrefix(body.EventKey, "approve:")
			aid = strings.TrimPrefix(strings.TrimPrefix(body.EventKey, "approve:"), "reject:")
		}
		msgID := strings.TrimSpace(body.MsgID)
		if msgID == "" {
			msgID = fmt.Sprintf("card:wecom:%s:%t:%s", aid, approved, extUID)
		}
		return &IMIncomingMessage{
			Platform:       "wecom",
			EventType:      "template_card_event",
			ExternalUserID: extUID,
			MessageID:      msgID,
			IsCardAction:   true,
			ApprovalID:     aid,
			Approved:       approved,
		}, nil
	}
	return &IMIncomingMessage{
		Platform:       "wecom",
		EventType:      "aibot.message",
		ExternalUserID: extUID,
		ChatID:         firstNonEmptyStr(body.ChatID, extUID, "ww_direct"),
		ChatType:       firstNonEmptyStr(body.ChatType, "single"),
		MessageID:      body.MsgID,
		Text:           cleanIMText(firstNonEmptyStr(body.Text.Content, body.Content)),
	}, nil
}

// ==================== PLATFORM SIGNATURE VERIFICATION ====================

// VerifyFeishuSignature verifies X-Lark-Signature = hex(sha256(timestamp + nonce + encryptKey + rawBody)).
func VerifyFeishuSignature(timestamp, nonce, encryptKey string, rawBody []byte, expectedSig string) bool {
	if strings.TrimSpace(encryptKey) == "" || strings.TrimSpace(expectedSig) == "" {
		return false
	}
	h := sha256.New()
	_, _ = h.Write([]byte(timestamp + nonce + encryptKey))
	_, _ = h.Write(rawBody)
	got := hex.EncodeToString(h.Sum(nil))
	return hmac.Equal([]byte(strings.ToLower(got)), []byte(strings.ToLower(strings.TrimSpace(expectedSig))))
}

// VerifyDingTalkSignature verifies DingTalk Robot/Stream sign = base64(hmac_sha256(secret, timestamp + "\n" + secret)).
func VerifyDingTalkSignature(timestamp, secret, expectedSig string) bool {
	if strings.TrimSpace(secret) == "" || strings.TrimSpace(expectedSig) == "" {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(timestamp + "\n" + secret))
	got := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(got), []byte(strings.TrimSpace(expectedSig)))
}

// VerifyWeComSignature verifies WeCom msg_signature = hex(sha1(sort(token, timestamp, nonce, msgEncrypt))).
func VerifyWeComSignature(token, timestamp, nonce, msgEncrypt, expectedSig string) bool {
	if strings.TrimSpace(token) == "" || strings.TrimSpace(expectedSig) == "" {
		return false
	}
	items := []string{token, timestamp, nonce}
	if msgEncrypt != "" {
		items = append(items, msgEncrypt)
	}
	sort.Strings(items)
	sum := sha1.Sum([]byte(strings.Join(items, "")))
	got := hex.EncodeToString(sum[:])
	return hmac.Equal([]byte(strings.ToLower(got)), []byte(strings.ToLower(strings.TrimSpace(expectedSig))))
}

// VerifyTimestampSkew rejects stale or future-dated webhook timestamps (supporting both Unix seconds
// for Feishu/WeCom and Unix milliseconds for DingTalk) to mitigate replay attacks.
func VerifyTimestampSkew(tsRaw string, maxSkew time.Duration) bool {
	s := strings.TrimSpace(tsRaw)
	if s == "" {
		return false
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		return false
	}
	var parsed time.Time
	if n > 1_000_000_000_000 { // milliseconds (DingTalk)
		parsed = time.UnixMilli(n)
	} else { // seconds (Feishu / WeCom)
		parsed = time.Unix(n, 0)
	}
	delta := time.Since(parsed)
	if delta < 0 {
		delta = -delta
	}
	if maxSkew <= 0 {
		maxSkew = 5 * time.Minute
	}
	return delta <= maxSkew
}

// IsResetSessionCommand detects explicit user commands to reset their multi-turn IM chat context.
func IsResetSessionCommand(text string) bool {
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "/new", "/reset", "/clear", "新对话", "重置对话", "清空上下文":
		return true
	default:
		return false
	}
}

// ParseIMRuntimeCommand parses lightweight context-management slash commands sent from Feishu / DingTalk / WeCom.
// Supported commands: "/compact [focus]", "/uncompact", "/pin <rule>", "/pin clear".
func ParseIMRuntimeCommand(text string) (cmd string, arg string) {
	s := strings.TrimSpace(text)
	lower := strings.ToLower(s)
	if lower == "/compact" || strings.HasPrefix(lower, "/compact ") {
		return "compact", strings.TrimSpace(s[len("/compact"):])
	}
	if lower == "/uncompact" {
		return "uncompact", ""
	}
	if lower == "/pin" || strings.HasPrefix(lower, "/pin ") {
		rest := strings.TrimSpace(s[len("/pin"):])
		restLower := strings.ToLower(rest)
		if rest == "" || restLower == "clear" || restLower == "reset" || rest == "清空" || rest == "清除" {
			return "pin_clear", ""
		}
		return "pin_set", rest
	}
	return "", ""
}

// ==================== NATIVE PLATFORM REPLY & APPROVAL CARD BUILDERS ====================

// BuildPlatformReplyCard renders a genuine Feishu Card v2 / DingTalk ActionCard / WeCom TemplateCard JSON payload.
func BuildPlatformReplyCard(platform, title, markdown string, toolsUsed []string, artifacts []map[string]any, department string) map[string]any {
	bodyMD := strings.TrimSpace(markdown)
	if len([]rune(bodyMD)) > 3600 {
		bodyMD = string([]rune(bodyMD)[:3600]) + "\n\n*(内容较长，请在企坞 Web 端查看完整版)*"
	}
	footer := fmt.Sprintf("CorpDock 企坞 · 部门权限 [%s]", firstNonEmptyStr(department, "总公司"))
	if len(toolsUsed) > 0 {
		footer += fmt.Sprintf(" · 调用工具 %s", strings.Join(toolsUsed, ", "))
	}

	switch strings.ToLower(platform) {
	case "feishu":
		elements := []map[string]any{
			{"tag": "markdown", "content": bodyMD},
		}
		for _, a := range artifacts {
			fn, _ := a["filename"].(string)
			dl, _ := a["download_url"].(string)
			if fn != "" {
				elements = append(elements, map[string]any{
					"tag":  "button",
					"text": map[string]any{"tag": "plain_text", "content": "📎 下载交付物: " + fn},
					"type": "primary",
					"behaviors": []map[string]any{
						{"type": "open_url", "default_url": dl},
					},
				})
			}
		}
		elements = append(elements, map[string]any{
			"tag":       "markdown",
			"content":   fmt.Sprintf("<font color='grey'>%s</font>", footer),
			"text_size": "notation",
		})
		return map[string]any{
			"schema": "2.0",
			"header": map[string]any{
				"template": "green",
				"title":    map[string]any{"tag": "plain_text", "content": firstNonEmptyStr(title, "CorpDock 企业数字员工回复")},
			},
			"body": map[string]any{
				"elements": elements,
			},
		}

	case "dingtalk":
		text := fmt.Sprintf("### %s\n\n%s\n\n> %s", firstNonEmptyStr(title, "CorpDock 企业数字员工回复"), bodyMD, footer)
		btns := make([]map[string]any, 0, len(artifacts))
		for _, a := range artifacts {
			fn, _ := a["filename"].(string)
			dl, _ := a["download_url"].(string)
			if fn != "" {
				btns = append(btns, map[string]any{"title": "下载 " + fn, "actionURL": dl})
			}
		}
		if len(btns) == 0 {
			btns = append(btns, map[string]any{"title": "在企坞控制台查看详情", "actionURL": "/"})
		}
		return map[string]any{
			"msgtype": "actionCard",
			"actionCard": map[string]any{
				"title":          firstNonEmptyStr(title, "CorpDock 企业数字员工回复"),
				"text":           text,
				"btnOrientation": "1",
				"btns":           btns,
			},
		}

	default: // wecom
		jumps := make([]map[string]any, 0, len(artifacts))
		for _, a := range artifacts {
			fn, _ := a["filename"].(string)
			dl, _ := a["download_url"].(string)
			if fn != "" {
				jumps = append(jumps, map[string]any{"type": 1, "title": "下载 " + fn, "url": dl})
			}
		}
		return map[string]any{
			"msgtype": "template_card",
			"template_card": map[string]any{
				"card_type": "text_notice",
				"source": map[string]any{
					"desc":       "CorpDock 企坞",
					"desc_color": 3,
				},
				"main_title": map[string]any{
					"title": firstNonEmptyStr(title, "CorpDock 企业数字员工回复"),
					"desc":  footer,
				},
				"sub_title_text": bodyMD,
				"jump_list":      jumps,
			},
		}
	}
}

// BuildPlatformApprovalCard builds an interactive HITL Approval Card for Feishu, DingTalk, or WeCom.
func BuildPlatformApprovalCard(platform string, card core.ApprovalCard) map[string]any {
	switch strings.ToLower(platform) {
	case "feishu":
		return map[string]any{
			"schema": "2.0",
			"header": map[string]any{
				"template": "orange",
				"title":    map[string]any{"tag": "plain_text", "content": "🛡️ 高危工具执行审批 · " + card.Title},
			},
			"body": map[string]any{
				"elements": []map[string]any{
					{
						"tag":     "markdown",
						"content": fmt.Sprintf("**审批单号**：`%s`\n**触发工具**：`%s`\n**申请人**：%s\n**操作说明**：%s", card.ApprovalID, card.ActionName, card.RequesterID, card.Description),
					},
					{
						"tag": "column_set",
						"columns": []map[string]any{
							{
								"tag": "column",
								"elements": []map[string]any{
									{
										"tag":  "button",
										"text": map[string]any{"tag": "plain_text", "content": "✅ 批准执行"},
										"type": "primary",
										"behaviors": []map[string]any{
											{"type": "callback", "value": map[string]any{"approval_id": card.ApprovalID, "approved": true, "action": "approve"}},
										},
									},
								},
							},
							{
								"tag": "column",
								"elements": []map[string]any{
									{
										"tag":  "button",
										"text": map[string]any{"tag": "plain_text", "content": "❌ 拒绝拦截"},
										"type": "danger",
										"behaviors": []map[string]any{
											{"type": "callback", "value": map[string]any{"approval_id": card.ApprovalID, "approved": false, "action": "reject"}},
										},
									},
								},
							},
						},
					},
				},
			},
		}

	case "dingtalk":
		return map[string]any{
			"msgtype": "actionCard",
			"actionCard": map[string]any{
				"title": "高危工具执行审批 · " + card.Title,
				"text": fmt.Sprintf("### 🛡️ 高危工具执行审批\n\n- **审批单号**：`%s`\n- **工具**：`%s`\n- **申请人**：%s\n- **内容**：%s",
					card.ApprovalID, card.ActionName, card.RequesterID, card.Description),
				"btnOrientation": "1",
				"btns": []map[string]any{
					{"title": "✅ 批准执行", "actionURL": fmt.Sprintf("/api/v1/channels/dingtalk/card-callback?approval_id=%s&approved=true", url.QueryEscape(card.ApprovalID))},
					{"title": "❌ 拒绝拦截", "actionURL": fmt.Sprintf("/api/v1/channels/dingtalk/card-callback?approval_id=%s&approved=false", url.QueryEscape(card.ApprovalID))},
				},
			},
		}

	default: // wecom button_interaction
		return map[string]any{
			"msgtype": "template_card",
			"template_card": map[string]any{
				"card_type": "button_interaction",
				"task_id":   card.ApprovalID,
				"source":    map[string]any{"desc": "CorpDock 企坞 · HITL 安全审批"},
				"main_title": map[string]any{
					"title": "高危工具执行审批 · " + card.Title,
					"desc":  fmt.Sprintf("工具 %s · 申请人 %s", card.ActionName, card.RequesterID),
				},
				"sub_title_text": card.Description,
				"button_list": []map[string]any{
					{"text": "批准执行", "style": 1, "key": "approve:" + card.ApprovalID},
					{"text": "拒绝拦截", "style": 3, "key": "reject:" + card.ApprovalID},
				},
			},
		}
	}
}

// ==================== LIVE OUTBOUND PUSH ADAPTER (core.ChannelAdapter) ====================

// TriIMAdapter implements core.ChannelAdapter for Feishu, DingTalk, and WeCom outbound delivery.
type TriIMAdapter struct {
	Platform  string
	AppID     string
	AppSecret string
	Client    *http.Client
}

func NewTriIMAdapter(platform, appID, appSecret string) *TriIMAdapter {
	return &TriIMAdapter{
		Platform:  strings.ToLower(platform),
		AppID:     strings.TrimSpace(appID),
		AppSecret: strings.TrimSpace(appSecret),
		Client:    &http.Client{Timeout: 15 * time.Second},
	}
}

func (a *TriIMAdapter) Name() string                  { return "tri-im:" + a.Platform }
func (a *TriIMAdapter) Start(_ context.Context) error { return nil }

func (a *TriIMAdapter) SendText(ctx context.Context, chatID string, text string) error {
	if a.AppID == "" || a.AppSecret == "" {
		return fmt.Errorf("%s 尚未配置 AppID/AppSecret，仅可在联调台预览原生卡片", a.Platform)
	}
	switch a.Platform {
	case "feishu":
		tok, err := a.fetchFeishuTenantToken(ctx)
		if err != nil {
			return err
		}
		contentJSON, _ := json.Marshal(map[string]string{"text": text})
		payload, _ := json.Marshal(map[string]string{
			"receive_id": chatID,
			"msg_type":   "text",
			"content":    string(contentJSON),
		})
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost,
			"https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id", bytes.NewReader(payload))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "application/json")
		resp, err := a.Client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 400 {
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			return fmt.Errorf("feishu send HTTP %d: %s", resp.StatusCode, string(b))
		}
		return nil
	case "dingtalk":
		// If AppID looks like a DingTalk custom robot webhook URL, sign with HMAC-SHA256 & POST!
		if strings.HasPrefix(a.AppID, "https://") {
			if err := security.ValidateExternalURL(ctx, a.AppID, false); err != nil {
				return err
			}
			ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
			mac := hmac.New(sha256.New, []byte(a.AppSecret))
			_, _ = mac.Write([]byte(ts + "\n" + a.AppSecret))
			sig := url.QueryEscape(base64.StdEncoding.EncodeToString(mac.Sum(nil)))
			u := a.AppID + "&timestamp=" + ts + "&sign=" + sig
			payload, _ := json.Marshal(map[string]any{"msgtype": "text", "text": map[string]string{"content": text}})
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(payload))
			if err != nil {
				return fmt.Errorf("invalid dingtalk webhook url: %w", err)
			}
			req.Header.Set("Content-Type", "application/json")
			resp, err := a.Client.Do(req)
			if err != nil {
				return err
			}
			defer resp.Body.Close()
			if resp.StatusCode >= 400 {
				return fmt.Errorf("dingtalk webhook HTTP %d", resp.StatusCode)
			}
			return nil
		}
		return errors.New("dingtalk app push requires Stream session or robot webhook URL")
	case "wecom":
		tokURL := fmt.Sprintf("https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=%s&corpsecret=%s",
			url.QueryEscape(a.AppID), url.QueryEscape(a.AppSecret))
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, tokURL, nil)
		resp, err := a.Client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		var tk struct {
			AccessToken string `json:"access_token"`
			ErrMsg      string `json:"errmsg"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&tk)
		if tk.AccessToken == "" {
			return fmt.Errorf("wecom token failed: %s", tk.ErrMsg)
		}
		payload, _ := json.Marshal(map[string]any{
			"touser":  chatID,
			"msgtype": "text",
			"text":    map[string]string{"content": text},
		})
		sendReq, _ := http.NewRequestWithContext(ctx, http.MethodPost,
			"https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token="+url.QueryEscape(tk.AccessToken), bytes.NewReader(payload))
		sendReq.Header.Set("Content-Type", "application/json")
		sendResp, err := a.Client.Do(sendReq)
		if err != nil {
			return err
		}
		defer sendResp.Body.Close()
		return nil
	default:
		return fmt.Errorf("unsupported platform: %s", a.Platform)
	}
}

func (a *TriIMAdapter) SendFile(ctx context.Context, chatID string, filename string, _ io.Reader) error {
	return a.SendText(ctx, chatID, fmt.Sprintf("📎 企坞已生成交付文件「%s」，请前往企坞控制台下载。", filename))
}

func (a *TriIMAdapter) SendApprovalCard(ctx context.Context, approverID string, card core.ApprovalCard) error {
	payload := BuildPlatformApprovalCard(a.Platform, card)
	raw, _ := json.Marshal(payload)
	return a.SendText(ctx, approverID, fmt.Sprintf("🛡️ 审批单 %s (%s): %s\n%s", card.ApprovalID, card.ActionName, card.Description, string(raw)))
}

func (a *TriIMAdapter) fetchFeishuTenantToken(ctx context.Context) (string, error) {
	body, _ := json.Marshal(map[string]string{"app_id": a.AppID, "app_secret": a.AppSecret})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost,
		"https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := a.Client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var res struct {
		TenantAccessToken string `json:"tenant_access_token"`
		Msg               string `json:"msg"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&res)
	if res.TenantAccessToken == "" {
		return "", fmt.Errorf("feishu tenant_access_token failed: %s", res.Msg)
	}
	return res.TenantAccessToken, nil
}

func firstNonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
