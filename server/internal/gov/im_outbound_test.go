package gov

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBuildIMBotPayloadAndSignatures(t *testing.T) {
	now := time.Unix(1735000000, 0)
	msg := IMOutboundMessage{
		Title:        "每日财务汇总",
		MarkdownBody: "**差旅报销**：本月共 12 笔，合计 ¥18,400",
		Status:       "success",
		MetaLines:    []string{"CorpDock 自动化", "耗时 1.2s"},
	}

	// Feishu interactive card + HMAC-SHA256 signature
	fb, err := BuildIMBotPayload("feishu", msg, now, "fs-secret-123")
	if err != nil {
		t.Fatalf("feishu payload err: %v", err)
	}
	var fObj map[string]any
	if err := json.Unmarshal(fb, &fObj); err != nil {
		t.Fatalf("feishu unmarshal: %v", err)
	}
	if fObj["msg_type"] != "interactive" {
		t.Fatalf("expected interactive card, got %v", fObj["msg_type"])
	}
	if fObj["timestamp"] != "1735000000" {
		t.Fatalf("unexpected feishu timestamp: %v", fObj["timestamp"])
	}
	wantSig := SignFeishuWebhook(1735000000, "fs-secret-123")
	if fObj["sign"] != wantSig || wantSig == "" {
		t.Fatalf("feishu signature mismatch: got %v want %s", fObj["sign"], wantSig)
	}

	// DingTalk markdown + query signature
	dtURL, err := AppendDingTalkSignature("https://oapi.dingtalk.com/robot/send?access_token=abc123", now.UnixMilli(), "SEC_dt_key")
	if err != nil {
		t.Fatalf("dingtalk sign url err: %v", err)
	}
	if !strings.Contains(dtURL, "timestamp=1735000000000") || !strings.Contains(dtURL, "sign=") {
		t.Fatalf("dingtalk signed URL missing params: %s", dtURL)
	}
	db, err := BuildIMBotPayload("dingtalk", msg, now, "SEC_dt_key")
	if err != nil || !strings.Contains(string(db), `"msgtype":"markdown"`) {
		t.Fatalf("dingtalk payload invalid: %v %s", err, string(db))
	}

	// WeCom markdown with warning color
	msg.Status = "failed"
	wb, err := BuildIMBotPayload("wecom", msg, now, "")
	if err != nil || !strings.Contains(string(wb), `color=\"warning\"`) {
		t.Fatalf("wecom warning payload invalid: %v %s", err, string(wb))
	}
}

func TestMaskWebhookURL(t *testing.T) {
	fMasked := MaskWebhookURL("https://open.feishu.cn/open-apis/bot/v2/hook/12345678-abcd-efgh-ijkl-999988887777")
	if strings.Contains(fMasked, "abcd-efgh") || !strings.Contains(fMasked, "1234****7777") {
		t.Fatalf("feishu webhook mask leaked token: %s", fMasked)
	}
	dMasked := MaskWebhookURL("https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890")
	if strings.Contains(dMasked, "123456") || !strings.Contains(dMasked, "abcd****7890") {
		t.Fatalf("dingtalk webhook mask leaked access_token: %s", dMasked)
	}
}

func TestDeliverIMWebhookHandlesBusinessErrorsAndSSRF(t *testing.T) {
	// 1. SSRF must block localhost when allowPrivate=false
	ssrfRes := DeliverIMWebhook(context.Background(), "feishu", "http://127.0.0.1:9999/hook", "", IMOutboundMessage{Title: "t", MarkdownBody: "b"}, false)
	if ssrfRes.OK || ssrfRes.ErrorCode != "ssrf_blocked" {
		t.Fatalf("expected ssrf_blocked, got %+v", ssrfRes)
	}

	// 2. HTTP 200 with platform errcode != 0 (DingTalk bad signature) must be treated as failed
	var gotQuery string
	var gotBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotQuery = r.URL.RawQuery
		raw, _ := io.ReadAll(r.Body)
		gotBody = string(raw)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/fail" {
			_, _ = w.Write([]byte(`{"errcode":310000,"errmsg":"sign not match"}`))
			return
		}
		_, _ = w.Write([]byte(`{"errcode":0,"errmsg":"ok"}`))
	}))
	defer srv.Close()

	failRes := DeliverIMWebhook(context.Background(), "dingtalk", srv.URL+"/fail?access_token=t1", "SEC_secret", IMOutboundMessage{
		Title: "告警测试", MarkdownBody: "内容", Status: "warning",
	}, true)
	if failRes.OK || failRes.ErrorCode != "dingtalk_310000" {
		t.Fatalf("expected dingtalk_310000 failure, got %+v", failRes)
	}
	if !strings.Contains(gotQuery, "sign=") || !strings.Contains(gotBody, "告警测试") {
		t.Fatalf("expected signed dingtalk delivery, query=%s body=%s", gotQuery, gotBody)
	}

	okRes := DeliverIMWebhook(context.Background(), "wecom", srv.URL+"/ok?key=k1", "", IMOutboundMessage{
		Title: "企微测试", MarkdownBody: "一切正常", Status: "success",
	}, true)
	if !okRes.OK || okRes.Status != "success" {
		t.Fatalf("expected wecom delivery ok, got %+v", okRes)
	}
}
