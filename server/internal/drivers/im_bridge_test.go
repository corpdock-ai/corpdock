package drivers

import (
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"sort"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestParsePlatformWebhooks_All3Platforms(t *testing.T) {
	// 1. Feishu URL verification challenge
	ch, err := ParsePlatformWebhook("feishu", []byte(`{"type":"url_verification","challenge":"abc123"}`))
	if err != nil || ch.Challenge != "abc123" || ch.EventType != "url_verification" {
		t.Fatalf("feishu challenge parse failed: %+v err=%v", ch, err)
	}

	// 2. Feishu im.message.receive_v1 with @_user_1 mention stripping
	fsRaw := []byte(`{
		"header":{"event_type":"im.message.receive_v1","event_id":"ev_1"},
		"event":{
			"sender":{"sender_id":{"open_id":"ou_demo_leo_feishu"}},
			"message":{"message_id":"om_1","chat_id":"oc_sales","chat_type":"group","content":"{\"text\":\"@_user_1 查询北京出差住宿标准\"}"}
		}
	}`)
	fsMsg, err := ParsePlatformWebhook("feishu", fsRaw)
	if err != nil || fsMsg.ExternalUserID != "ou_demo_leo_feishu" || fsMsg.Text != "查询北京出差住宿标准" || fsMsg.ChatType != "group" {
		t.Fatalf("feishu message parse failed: %+v err=%v", fsMsg, err)
	}

	// 3. Feishu card callback
	fsCard, err := ParsePlatformWebhook("feishu", []byte(`{"event":{"operator":{"open_id":"ou_demo_leo_feishu"},"action":{"value":{"approval_id":"appr-999","approved":true}}}}`))
	if err != nil || !fsCard.IsCardAction || fsCard.ApprovalID != "appr-999" || !fsCard.Approved {
		t.Fatalf("feishu card callback parse failed: %+v err=%v", fsCard, err)
	}

	// 4. DingTalk Stream JSON
	dtRaw := []byte(`{"msgId":"dt_1","conversationId":"cid_01","conversationType":"2","senderStaffId":"staff_demo_leo_dt","text":{"content":"@企坞助手 查 Q4 营收"}}`)
	dtMsg, err := ParsePlatformWebhook("dingtalk", dtRaw)
	if err != nil || dtMsg.ExternalUserID != "staff_demo_leo_dt" || dtMsg.Text != "查 Q4 营收" || dtMsg.ChatType != "group" {
		t.Fatalf("dingtalk parse failed: %+v err=%v", dtMsg, err)
	}

	// 5. WeCom classic XML + template_card_event
	wcXML := []byte(`<xml><FromUserName>wo_demo_leo_wecom</FromUserName><MsgType>text</MsgType><Content>查询报销额度</Content><MsgId>wc_1</MsgId></xml>`)
	wcMsg, err := ParsePlatformWebhook("wecom", wcXML)
	if err != nil || wcMsg.ExternalUserID != "wo_demo_leo_wecom" || wcMsg.Text != "查询报销额度" {
		t.Fatalf("wecom xml parse failed: %+v err=%v", wcMsg, err)
	}
	wcCardXML := []byte(`<xml><FromUserName>wo_demo_leo_wecom</FromUserName><Event>template_card_event</Event><EventKey>approve:appr-777</EventKey></xml>`)
	wcCard, err := ParsePlatformWebhook("wecom", wcCardXML)
	if err != nil || !wcCard.IsCardAction || wcCard.ApprovalID != "appr-777" || !wcCard.Approved {
		t.Fatalf("wecom card xml parse failed: %+v err=%v", wcCard, err)
	}
}

func TestPlatformSignatureVerifiers(t *testing.T) {
	// Feishu SHA-256
	body := []byte(`{"hello":"world"}`)
	h := sha256.New()
	_, _ = h.Write([]byte("1700000000" + "nonce1" + "enc-key"))
	_, _ = h.Write(body)
	fsSig := hex.EncodeToString(h.Sum(nil))
	if !VerifyFeishuSignature("1700000000", "nonce1", "enc-key", body, fsSig) {
		t.Fatalf("expected valid feishu signature")
	}
	if VerifyFeishuSignature("1700000000", "nonce1", "wrong-key", body, fsSig) {
		t.Fatalf("expected invalid feishu signature with wrong key")
	}

	// DingTalk HMAC-SHA256
	mac := hmac.New(sha256.New, []byte("dt-secret"))
	_, _ = mac.Write([]byte("1700000000000\ndt-secret"))
	dtSig := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if !VerifyDingTalkSignature("1700000000000", "dt-secret", dtSig) {
		t.Fatalf("expected valid dingtalk signature")
	}

	// WeCom SHA-1
	parts := []string{"wc-tok", "1700000000", "nonce9", "encmsg"}
	sort.Strings(parts)
	sum := sha1.Sum([]byte(strings.Join(parts, "")))
	wcSig := hex.EncodeToString(sum[:])
	if !VerifyWeComSignature("wc-tok", "1700000000", "nonce9", "encmsg", wcSig) {
		t.Fatalf("expected valid wecom signature")
	}
}

func TestBuildPlatformCards(t *testing.T) {
	card := core.ApprovalCard{
		ApprovalID:  "appr-123",
		Title:       "ERP 改价审批",
		ActionName:  "update_price",
		RequesterID: "张三 (销售经理)",
		Description: "将 SKU-1001 折扣由 9.5 折调整为 8.8 折",
	}
	for _, plat := range []string{"feishu", "dingtalk", "wecom"} {
		reply := BuildPlatformReplyCard(plat, "回复标题", "一线城市 550 元/晚", []string{"kb_search"}, nil, "销售部")
		if len(reply) == 0 {
			t.Fatalf("empty reply card for %s", plat)
		}
		appr := BuildPlatformApprovalCard(plat, card)
		if len(appr) == 0 {
			t.Fatalf("empty approval card for %s", plat)
		}
	}
}

func TestParseIMRuntimeCommand(t *testing.T) {
	cmd, arg := ParseIMRuntimeCommand("/compact 保留差旅金额和审批结论")
	if cmd != "compact" || arg != "保留差旅金额和审批结论" {
		t.Fatalf("unexpected compact parse: %q %q", cmd, arg)
	}
	cmd, arg = ParseIMRuntimeCommand("/COMPACT")
	if cmd != "compact" || arg != "" {
		t.Fatalf("unexpected bare compact parse: %q %q", cmd, arg)
	}
	cmd, arg = ParseIMRuntimeCommand("/uncompact")
	if cmd != "uncompact" || arg != "" {
		t.Fatalf("unexpected uncompact parse: %q %q", cmd, arg)
	}
	cmd, arg = ParseIMRuntimeCommand("/pin 金额保留两位小数，单位万元")
	if cmd != "pin_set" || arg != "金额保留两位小数，单位万元" {
		t.Fatalf("unexpected pin_set parse: %q %q", cmd, arg)
	}
	cmd, arg = ParseIMRuntimeCommand("/pin clear")
	if cmd != "pin_clear" || arg != "" {
		t.Fatalf("unexpected pin_clear parse: %q %q", cmd, arg)
	}
	cmd, _ = ParseIMRuntimeCommand("查一下今天差旅报销标准")
	if cmd != "" {
		t.Fatalf("ordinary text must not match runtime command, got %q", cmd)
	}
}
