package drivers

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestIssue8_BrowseViaNativeCDPSidecar(t *testing.T) {
	var closedTarget atomic.Bool
	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/json/version":
			_, _ = w.Write([]byte(`{"Browser":"HeadlessChrome/130.0"}`))
		case r.URL.Path == "/json/new":
			wsURL := "ws" + strings.TrimPrefix(srvURL, "http") + "/devtools/page/TAB1"
			_, _ = fmt.Fprintf(w, `{"id":"TAB1","webSocketDebuggerUrl":%q}`, wsURL)
		case r.URL.Path == "/json/close/TAB1":
			closedTarget.Store(true)
			_, _ = w.Write([]byte(`Target is closing`))
		case r.URL.Path == "/devtools/page/TAB1":
			key := r.Header.Get("Sec-WebSocket-Key")
			hj, _ := w.(http.Hijacker)
			conn, rw, err := hj.Hijack()
			if err != nil {
				return
			}
			defer conn.Close()
			sum := sha1.Sum([]byte(key + wsMagicGUID))
			accept := base64.StdEncoding.EncodeToString(sum[:])
			_, _ = rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n")
			_ = rw.Flush()

			writeText := func(s string) {
				b := []byte(s)
				hdr := []byte{0x81}
				if len(b) < 126 {
					hdr = append(hdr, byte(len(b)))
				} else {
					hdr = append(hdr, 126, byte(len(b)>>8), byte(len(b)))
				}
				_, _ = conn.Write(hdr)
				_, _ = conn.Write(b)
			}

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
					_, _ = io.ReadFull(br, ext[:])
					plen = int(binary.BigEndian.Uint16(ext[:]))
				}
				var mask [4]byte
				if masked {
					_, _ = io.ReadFull(br, mask[:])
				}
				buf := make([]byte, plen)
				if plen > 0 {
					_, _ = io.ReadFull(br, buf)
					if masked {
						for i := range buf {
							buf[i] ^= mask[i%4]
						}
					}
				}
				if op == wsOpClose {
					return
				}
				var req struct {
					ID     int    `json:"id"`
					Method string `json:"method"`
				}
				_ = json.Unmarshal(buf, &req)
				switch req.Method {
				case "Page.enable":
					writeText(fmt.Sprintf(`{"id":%d,"result":{}}`, req.ID))
				case "Page.navigate":
					writeText(fmt.Sprintf(`{"id":%d,"result":{"frameId":"F1"}}`, req.ID))
					writeText(`{"method":"Page.loadEventFired","params":{"timestamp":123.45}}`)
				case "Runtime.evaluate":
					html := `<html><head><title>CorpDock SPA</title></head><body><main><h1>Hydrated SPA</h1><p>Revenue is $42M.</p><a href="/docs">Docs</a></main></body></html>`
					respObj := map[string]any{
						"id": req.ID,
						"result": map[string]any{
							"result": map[string]any{"type": "string", "value": html},
						},
					}
					rb, _ := json.Marshal(respObj)
					writeText(string(rb))
				}
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	res, err := browseViaCDPSidecar(context.Background(), srv.URL, "https://app.example.com/spa", 4000, true)
	if err != nil {
		t.Fatalf("expected native CDP browse to succeed without hitting /content 404, got err=%v", err)
	}
	if res.Engine != "cdp-chromium" {
		t.Fatalf("expected engine cdp-chromium, got %q", res.Engine)
	}
	if !strings.Contains(res.Markdown, "Hydrated SPA") || !strings.Contains(res.Markdown, "$42M") {
		t.Fatalf("expected hydrated SPA markdown, got %q", res.Markdown)
	}
	if len(res.Links) == 0 || res.Links[0].Href != "https://app.example.com/docs" {
		t.Fatalf("expected extracted links from CDP HTML, got %+v", res.Links)
	}
	if !closedTarget.Load() {
		t.Fatalf("expected CDP target TAB1 to be closed after browse")
	}
}

func TestIssue7_BuildSandboxKillCmd(t *testing.T) {
	if cmd := buildSandboxKillCmd(0); cmd != nil {
		t.Fatalf("expected nil kill cmd for pid 0, got %v", cmd)
	}
	if cmd := buildSandboxKillCmd(1); cmd != nil {
		t.Fatalf("must NEVER kill container PID 1, got %v", cmd)
	}
	cmd := buildSandboxKillCmd(4242)
	if len(cmd) != 3 || cmd[0] != "sh" || !strings.Contains(cmd[2], "kill -TERM -4242") || !strings.Contains(cmd[2], "kill -KILL -4242") {
		t.Fatalf("unexpected sandbox kill cmd: %v", cmd)
	}
}
