package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandleProbeConnector_SSRFAndMockMCP(t *testing.T) {
	srv := &Server{}

	// 1. Empty endpoint -> 400
	reqEmpty := httptest.NewRequest(http.MethodPost, "/api/v1/connectors/probe", bytes.NewBufferString(`{"endpoint_url":""}`))
	recEmpty := httptest.NewRecorder()
	srv.handleProbeConnector(recEmpty, reqEmpty)
	if recEmpty.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty endpoint_url, got %d", recEmpty.Code)
	}

	// 2. Cloud metadata SSRF endpoint -> 400
	for _, bad := range []string{
		"http://169.254.169.254/latest/meta-data/",
		"file:///etc/passwd",
		"ftp://internal.corp/mcp",
	} {
		payload, _ := json.Marshal(map[string]any{"endpoint_url": bad})
		reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/connectors/probe", bytes.NewReader(payload))
		recBad := httptest.NewRecorder()
		srv.handleProbeConnector(recBad, reqBad)
		if recBad.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 SSRF block for %q, got %d (%s)", bad, recBad.Code, recBad.Body.String())
		}
	}

	// 3. Real mock Streamable HTTP MCP server -> ok=true, count=2, latency_ms >= 0
	mockMCP := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var rpc struct {
			ID     int    `json:"id"`
			Method string `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&rpc)
		w.Header().Set("Content-Type", "application/json")
		switch rpc.Method {
		case "initialize":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      rpc.ID,
				"result": map[string]any{
					"protocolVersion": "2025-03-26",
					"serverInfo":      map[string]any{"name": "mock-erp-mcp", "version": "1.2.0"},
				},
			})
		case "tools/list":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      rpc.ID,
				"result": map[string]any{
					"tools": []map[string]any{
						{"name": "query_inventory", "description": "查询库存"},
						{"name": "update_order_price", "description": "高危：修改订单价格"},
					},
				},
			})
		default:
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{}}`))
		}
	}))
	defer mockMCP.Close()

	goodBody, _ := json.Marshal(map[string]any{"endpoint_url": mockMCP.URL, "timeout_sec": 5})
	reqGood := httptest.NewRequest(http.MethodPost, "/api/v1/connectors/probe", bytes.NewReader(goodBody))
	recGood := httptest.NewRecorder()
	srv.handleProbeConnector(recGood, reqGood)
	if recGood.Code != http.StatusOK {
		t.Fatalf("expected 200 for mock MCP probe, got %d: %s", recGood.Code, recGood.Body.String())
	}
	var out struct {
		OK        bool   `json:"ok"`
		Server    string `json:"server"`
		Count     int    `json:"count"`
		LatencyMs int64  `json:"latency_ms"`
	}
	if err := json.Unmarshal(recGood.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode probe response: %v", err)
	}
	if !out.OK || out.Count != 2 || out.LatencyMs < 0 {
		t.Fatalf("unexpected probe response: %+v", out)
	}
}
