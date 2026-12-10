package drivers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestMCPClient_JSONAndSSEAndSessionPropagation(t *testing.T) {
	var initCount atomic.Int32
	var seenSession, seenAuth string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		var rpc struct {
			ID     int            `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.NewDecoder(r.Body).Decode(&rpc)

		switch rpc.Method {
		case "initialize":
			initCount.Add(1)
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Mcp-Session-Id", "mcp-sess-42")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      rpc.ID,
				"result": map[string]any{
					"serverInfo": map[string]string{"name": "corp-erp", "version": "2.1"},
				},
			})
		case "tools/list":
			seenSession = r.Header.Get("Mcp-Session-Id")
			// Respond via Streamable HTTP SSE stream!
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintln(w, "event: message")
			fmt.Fprintln(w, `data: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"query_orders","description":"查订单","inputSchema":{"type":"object","required":["region"],"properties":{"region":{"type":"string","description":"大区"},"limit":{"type":"integer"},"tags":{"type":"array"},"exact":{"type":"boolean"}}}}]}}`)
			fmt.Fprintln(w)
		case "tools/call":
			name, _ := rpc.Params["name"].(string)
			w.Header().Set("Content-Type", "application/json")
			if name == "fail_tool" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"jsonrpc": "2.0",
					"id":      rpc.ID,
					"result": map[string]any{
						"isError": true,
						"content": []map[string]string{{"type": "text", "text": "permission denied"}},
					},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      rpc.ID,
				"result": map[string]any{
					"content": []map[string]string{
						{"type": "text", "text": "订单总数: 128"},
						{"type": "text", "text": "华东占比: 42%"},
					},
				},
			})
		}
	}))
	defer srv.Close()

	c := NewMCPClient(srv.URL, "secret-token-xyz")
	info, err := c.Initialize(context.Background())
	if err != nil || info != "corp-erp 2.1" {
		t.Fatalf("Initialize failed: info=%q err=%v", info, err)
	}
	tools, err := c.ListTools(context.Background())
	if err != nil || len(tools) != 1 || tools[0].Name != "query_orders" {
		t.Fatalf("ListTools SSE failed: tools=%+v err=%v", tools, err)
	}
	if initCount.Load() != 1 {
		t.Fatalf("expected single initialize handshake (no duplicate call), got %d", initCount.Load())
	}
	if seenSession != "mcp-sess-42" {
		t.Fatalf("expected Mcp-Session-Id propagation, got %q", seenSession)
	}
	if seenAuth != "Bearer secret-token-xyz" {
		t.Fatalf("expected Bearer auth header, got %q", seenAuth)
	}

	out, err := c.CallTool(context.Background(), "query_orders", map[string]any{"region": "华东"})
	if err != nil || !strings.Contains(out, "订单总数: 128") || !strings.Contains(out, "华东占比: 42%") {
		t.Fatalf("CallTool failed: out=%q err=%v", out, err)
	}

	errOut, err := c.CallTool(context.Background(), "fail_tool", nil)
	if err == nil || !strings.Contains(errOut, "permission denied") {
		t.Fatalf("expected isError failure, got out=%q err=%v", errOut, err)
	}

	// Verify MCPToolToEinoInfo schema mapping
	ei := MCPToolToEinoInfo("mcp_erp_query_orders", "金蝶ERP", tools[0])
	if ei.Name != "mcp_erp_query_orders" || !strings.Contains(ei.Desc, "[MCP:金蝶ERP]") {
		t.Fatalf("unexpected Eino ToolInfo: %+v", ei)
	}
	js, err := ei.ParamsOneOf.ToJSONSchema()
	if err != nil || js == nil {
		t.Fatalf("ToJSONSchema failed: %v", err)
	}
	if _, ok := js.Properties.Get("tags"); !ok {
		t.Fatalf("expected array param 'tags' in JSON schema")
	}
	_ = schema.String
}

func TestMCPClient_ErrorPaths(t *testing.T) {
	c := NewMCPClient("", "")
	if _, err := c.Initialize(context.Background()); err == nil {
		t.Fatalf("expected error for empty endpoint")
	}

	rpcErrSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"method not found"}}`))
	}))
	defer rpcErrSrv.Close()
	if _, err := NewMCPClient(rpcErrSrv.URL, "").Initialize(context.Background()); err == nil || !strings.Contains(err.Error(), "-32601") {
		t.Fatalf("expected JSON-RPC error -32601, got %v", err)
	}
}
