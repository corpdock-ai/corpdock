package drivers

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// startMockWSServer starts a minimal RFC 6455 WebSocket echo/push test server on localhost.
func startMockWSServer(t *testing.T, onConnect func(r *http.Request, sendText func(string))) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := r.Header.Get("Sec-WebSocket-Key")
		if key == "" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		hj, ok := w.(http.Hijacker)
		if !ok {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		conn, rw, err := hj.Hijack()
		if err != nil {
			return
		}
		defer conn.Close()

		sum := sha1.Sum([]byte(key + wsMagicGUID))
		accept := base64.StdEncoding.EncodeToString(sum[:])
		_, _ = rw.WriteString(
			"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n",
		)
		_ = rw.Flush()

		var writeMu sync.Mutex
		writeFrame := func(op byte, data []byte) {
			writeMu.Lock()
			defer writeMu.Unlock()
			hdr := []byte{0x80 | op}
			if len(data) < 126 {
				hdr = append(hdr, byte(len(data)))
			} else {
				hdr = append(hdr, 126, byte(len(data)>>8), byte(len(data)))
			}
			_, _ = conn.Write(hdr)
			if len(data) > 0 {
				_, _ = conn.Write(data)
			}
		}

		if onConnect != nil {
			onConnect(r, func(msg string) {
				writeFrame(wsOpText, []byte(msg))
			})
		}

		// Read client frames (masked) until EOF/close; reply Pong to Ping.
		br := bufio.NewReader(conn)
		for {
			var h [2]byte
			if _, err := io.ReadFull(br, h[:]); err != nil {
				return
			}
			op := h[0] & 0x0F
			masked := (h[1] & 0x80) != 0
			plen := int(h[1] & 0x7F)
			if plen == 126 {
				var ext [2]byte
				if _, err := io.ReadFull(br, ext[:]); err != nil {
					return
				}
				plen = int(binary.BigEndian.Uint16(ext[:]))
			}
			var mask [4]byte
			if masked {
				if _, err := io.ReadFull(br, mask[:]); err != nil {
					return
				}
			}
			buf := make([]byte, plen)
			if plen > 0 {
				if _, err := io.ReadFull(br, buf); err != nil {
					return
				}
				if masked {
					for i := range buf {
						buf[i] ^= mask[i%4]
					}
				}
			}
			switch op {
			case wsOpClose:
				return
			case wsOpPing:
				writeFrame(wsOpPong, buf)
			}
		}
	}))
}

func TestIMLongConnManagerFeishuAndDingTalkLifecycle(t *testing.T) {
	received := make(chan string, 8)
	var seenDingTicket string
	var ticketMu sync.Mutex

	wsSrv := startMockWSServer(t, func(r *http.Request, sendText func(string)) {
		if strings.HasPrefix(r.URL.Path, "/connect") {
			ticketMu.Lock()
			seenDingTicket = r.URL.Query().Get("ticket")
			ticketMu.Unlock()
			sendText(`{"event":"dingtalk_hello"}`)
		} else {
			sendText(`{"event":"feishu_hello"}`)
		}
	})
	defer wsSrv.Close()
	wsBase := "ws" + strings.TrimPrefix(wsSrv.URL, "http")

	feishuSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["AppID"] == "bad" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"code":10014,"msg":"invalid app secret"}`))
			return
		}
		_, _ = fmt.Fprintf(w, `{"code":0,"msg":"ok","data":{"URL":"%s/ws/v2?ticket=secret-token","ClientConfig":{"PingInterval":30}}}`, wsBase)
	}))
	defer feishuSrv.Close()

	dingSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"endpoint":"%s/connect","ticket":"dt-ticket-xyz"}`, wsBase)
	}))
	defer dingSrv.Close()

	mgr := NewIMLongConnManager()
	mgr.baseBackoff = 20 * time.Millisecond
	mgr.endpointURLs["feishu"] = feishuSrv.URL
	mgr.endpointURLs["dingtalk"] = dingSrv.URL
	mgr.SetMessageHandler(func(platform string, payload []byte) {
		received <- platform + ":" + string(payload)
	})
	defer mgr.StopAll()

	// Reject unsupported platform (wecom) and missing credentials
	if _, err := mgr.Start("wecom", "id", "sec"); err == nil {
		t.Fatal("expected error starting longconn for wecom")
	}
	if _, err := mgr.Start("feishu", "", ""); err == nil {
		t.Fatal("expected error when credentials empty")
	}

	// Start Feishu and verify REAL WebSocket connection + sanitized endpoint host (no secret query ticket!)
	if _, err := mgr.Start("feishu", "cli_ok", "sec_ok"); err != nil {
		t.Fatalf("Start feishu failed: %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		st := mgr.Snapshot("feishu")
		if st.State == LongConnConnected {
			if st.EndpointHost != wsBase+"/ws/v2" {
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
		t.Fatalf("expected feishu connected over real WS, got %+v", st)
	}

	// Start DingTalk Stream and verify real WS dial carried ticket query parameter
	if _, err := mgr.Start("dingtalk", "ding_ok", "ding_sec"); err != nil {
		t.Fatalf("Start dingtalk failed: %v", err)
	}
	deadline = time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if mgr.Snapshot("dingtalk").State == LongConnConnected {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if st := mgr.Snapshot("dingtalk"); st.State != LongConnConnected {
		t.Fatalf("expected dingtalk connected over real WS, got %+v", st)
	}
	ticketMu.Lock()
	gotTicket := seenDingTicket
	ticketMu.Unlock()
	if gotTicket != "dt-ticket-xyz" {
		t.Fatalf("expected DingTalk WS dial to include ticket query param, got %q", gotTicket)
	}

	// Verify real inbound WebSocket frames were delivered to handler
	select {
	case msg := <-received:
		if !strings.Contains(msg, "hello") {
			t.Fatalf("unexpected inbound ws message: %q", msg)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("expected real inbound WebSocket message delivery")
	}

	// Concurrent Start/Stop stress: must NOT race or leak supervisor goroutines
	beforeG := runtime.NumGoroutine()
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if idx%2 == 0 {
				_, _ = mgr.Start("feishu", "cli_ok", "sec_ok")
			} else {
				mgr.Stop("feishu")
			}
		}(i)
	}
	wg.Wait()
	mgr.StopAll()
	time.Sleep(100 * time.Millisecond)
	afterG := runtime.NumGoroutine()
	if afterG > beforeG+6 {
		t.Fatalf("suspected goroutine leak after concurrent Start/Stop: before=%d after=%d", beforeG, afterG)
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

	mgr.StopAll()
	for _, st := range mgr.SnapshotAll() {
		if st.State != LongConnStopped {
			t.Fatalf("expected stopped after StopAll, got %+v", st)
		}
	}
}
