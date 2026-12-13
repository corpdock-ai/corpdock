package drivers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestIMLongConnManagerFeishuAndDingTalkLifecycle(t *testing.T) {
	feishuSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["AppID"] == "bad" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"code":10014,"msg":"invalid app secret"}`))
			return
		}
		_, _ = w.Write([]byte(`{"code":0,"msg":"ok","data":{"URL":"wss://msg-frontier.feishu.cn/ws/v2?ticket=secret-token","ClientConfig":{"PingInterval":30}}}`))
	}))
	defer feishuSrv.Close()

	dingSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"endpoint":"wss://wss-open-connection.dingtalk.com:443/connect","ticket":"dt-ticket-xyz"}`))
	}))
	defer dingSrv.Close()

	mgr := NewIMLongConnManager()
	mgr.baseBackoff = 20 * time.Millisecond
	mgr.endpointURLs["feishu"] = feishuSrv.URL
	mgr.endpointURLs["dingtalk"] = dingSrv.URL
	defer mgr.StopAll()

	// Reject unsupported platform (wecom) and missing credentials
	if _, err := mgr.Start("wecom", "id", "sec"); err == nil {
		t.Fatal("expected error starting longconn for wecom")
	}
	if _, err := mgr.Start("feishu", "", ""); err == nil {
		t.Fatal("expected error when credentials empty")
	}

	// Start Feishu and verify transition to connected + sanitized endpoint host (no secret query ticket!)
	if _, err := mgr.Start("feishu", "cli_ok", "sec_ok"); err != nil {
		t.Fatalf("Start feishu failed: %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		st := mgr.Snapshot("feishu")
		if st.State == LongConnConnected {
			if st.EndpointHost != "wss://msg-frontier.feishu.cn/ws/v2" {
				t.Fatalf("expected sanitized endpoint host without ticket, got %q", st.EndpointHost)
			}
			if st.PingIntervalSec != 30 {
				t.Fatalf("expected ping interval 30s, got %d", st.PingIntervalSec)
			}
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if st := mgr.Snapshot("feishu"); st.State != LongConnConnected {
		t.Fatalf("expected feishu connected, got %+v", st)
	}

	// Start DingTalk Stream and verify connected
	if _, err := mgr.Start("dingtalk", "ding_ok", "ding_sec"); err != nil {
		t.Fatalf("Start dingtalk failed: %v", err)
	}
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if mgr.Snapshot("dingtalk").State == LongConnConnected {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if st := mgr.Snapshot("dingtalk"); st.State != LongConnConnected {
		t.Fatalf("expected dingtalk connected, got %+v", st)
	}

	// Fatal auth failure transitions to error cleanly
	if _, err := mgr.Start("feishu", "bad", "bad"); err != nil {
		t.Fatalf("Start bad feishu failed synchronously: %v", err)
	}
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if mgr.Snapshot("feishu").State == LongConnError {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if st := mgr.Snapshot("feishu"); st.State != LongConnError {
		t.Fatalf("expected feishu fatal auth error state, got %+v", st)
	}

	// StopAll resets both to stopped cleanly
	mgr.StopAll()
	for _, st := range mgr.SnapshotAll() {
		if st.State != LongConnStopped {
			t.Fatalf("expected stopped after StopAll, got %+v", st)
		}
	}
}
