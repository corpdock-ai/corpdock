package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestIMManagerTestPlatformCredentials(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/feishu":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["app_id"] == "cli_ok" && body["app_secret"] == "sec_ok" {
				_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "msg": "ok", "tenant_access_token": "t-secret-never-return", "expire": 7200})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 10003, "msg": "invalid app_secret"})
		case "/dingtalk":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["appKey"] == "ding_ok" && body["appSecret"] == "sec_ok" {
				_ = json.NewEncoder(w).Encode(map[string]any{"accessToken": "dt-secret", "expireIn": 7200})
				return
			}
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "InvalidAuthentication", "message": "appSecret mismatch"})
		case "/wecom":
			if r.URL.Query().Get("corpid") == "ww_ok" && r.URL.Query().Get("corpsecret") == "sec_ok" {
				_ = json.NewEncoder(w).Encode(map[string]any{"errcode": 0, "errmsg": "ok", "access_token": "wc-secret", "expires_in": 7200})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"errcode": 40013, "errmsg": "invalid corpid"})
		}
	}))
	defer ts.Close()

	mgr := NewIMManager()
	mgr.endpointURLs = map[string]string{
		"feishu":   ts.URL + "/feishu",
		"dingtalk": ts.URL + "/dingtalk",
		"wecom":    ts.URL + "/wecom",
	}

	// Missing credentials
	miss := mgr.TestPlatformCredentials(context.Background(), "feishu", "", "")
	if miss.Configured || miss.OK || miss.ErrorCode != "missing_credentials" {
		t.Fatalf("expected missing_credentials, got %+v", miss)
	}

	// Feishu OK & never leaks raw token
	fOK := mgr.TestPlatformCredentials(context.Background(), "feishu", "cli_ok", "sec_ok")
	if !fOK.OK || fOK.TokenExpires != 7200 || strings.Contains(fOK.Message, "t-secret-never-return") {
		t.Fatalf("unexpected feishu ok result: %+v", fOK)
	}
	fBad := mgr.TestPlatformCredentials(context.Background(), "feishu", "cli_ok", "wrong")
	if fBad.OK || fBad.ErrorCode != "feishu_10003" {
		t.Fatalf("expected feishu_10003 failure, got %+v", fBad)
	}

	// DingTalk OK & error
	dOK := mgr.TestPlatformCredentials(context.Background(), "dingtalk", "ding_ok", "sec_ok")
	if !dOK.OK || dOK.TokenExpires != 7200 {
		t.Fatalf("unexpected dingtalk ok: %+v", dOK)
	}
	dBad := mgr.TestPlatformCredentials(context.Background(), "dingtalk", "ding_ok", "bad")
	if dBad.OK || dBad.ErrorCode != "InvalidAuthentication" {
		t.Fatalf("expected InvalidAuthentication, got %+v", dBad)
	}

	// WeCom OK (corpid:agentid parsing) & error
	wOK := mgr.TestPlatformCredentials(context.Background(), "wecom", "ww_ok:1000002", "sec_ok")
	if !wOK.OK || wOK.TokenExpires != 7200 {
		t.Fatalf("unexpected wecom ok: %+v", wOK)
	}
	wBad := mgr.TestPlatformCredentials(context.Background(), "wecom", "ww_bad", "sec_ok")
	if wBad.OK || wBad.ErrorCode != "wecom_40013" {
		t.Fatalf("expected wecom_40013, got %+v", wBad)
	}
}

func TestIMManagerConcurrentTelemetry(t *testing.T) {
	mgr := NewIMManager()
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			mgr.RecordInbound("feishu", idx%3 == 0)
			mgr.RecordCardCallback("feishu")
			_ = mgr.Snapshot("feishu")
		}(i)
	}
	wg.Wait()
	snap := mgr.Snapshot("feishu")
	if snap.InboundMessages != 12 || snap.BlockedMessages != 4 || snap.CardCallbacks != 12 {
		t.Fatalf("unexpected telemetry snapshot: %+v", snap)
	}
}
