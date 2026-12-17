package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
)

func TestBuiltInMCPServer_AuthAndProtocolLifecycle(t *testing.T) {
	cfg := config.Config{MasterKey: "test-master-key-32-bytes-minimum!!", AuthMode: "required"}
	s := &Server{cfg: cfg}

	// 1. Unauthenticated call must fail 401
	recUnauth := httptest.NewRecorder()
	s.handleBuiltInMCPPost(recUnauth, httptest.NewRequest(http.MethodPost, "/api/v1/mcp", bytes.NewBufferString(`{"jsonrpc":"2.0","id":1,"method":"ping"}`)))
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated MCP call, got %d", recUnauth.Code)
	}

	// Mint a valid test JWT for user-admin (store==nil falls back cleanly to leo super_admin in loadPrincipalFromDB)
	tok, err := SignPrincipalToken(cfg.MasterKey, "user-admin", "super_admin", "dept-root", time.Hour)
	if err != nil {
		t.Fatalf("SignPrincipalToken failed: %v", err)
	}

	callMCP := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/mcp", bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		s.handleBuiltInMCPPost(rec, req)
		return rec
	}

	// 2. initialize negotiates 2026-07-28 and returns serverInfo
	recInit := callMCP(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28"}}`)
	if recInit.Code != http.StatusOK {
		t.Fatalf("initialize status=%d body=%s", recInit.Code, recInit.Body.String())
	}
	var initResp struct {
		Result struct {
			ProtocolVersion string `json:"protocolVersion"`
			ServerInfo      struct {
				Name string `json:"name"`
			} `json:"serverInfo"`
		} `json:"result"`
	}
	if err := json.Unmarshal(recInit.Body.Bytes(), &initResp); err != nil {
		t.Fatalf("invalid initialize json: %v", err)
	}
	if initResp.Result.ProtocolVersion != "2026-07-28" || initResp.Result.ServerInfo.Name != "corpdock-mcp-server" {
		t.Fatalf("unexpected initialize result: %+v", initResp)
	}

	// 3. notifications/initialized returns 202 Accepted
	recNotif := callMCP(`{"jsonrpc":"2.0","method":"notifications/initialized"}`)
	if recNotif.Code != http.StatusAccepted {
		t.Fatalf("expected 202 for notifications/initialized, got %d", recNotif.Code)
	}

	// 4. tools/list returns all 5 curated enterprise tools
	recTools := callMCP(`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	var toolsResp struct {
		Result struct {
			Tools []mcpToolDef `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(recTools.Body.Bytes(), &toolsResp); err != nil {
		t.Fatalf("invalid tools/list json: %v", err)
	}
	if len(toolsResp.Result.Tools) != 5 {
		t.Fatalf("expected 5 built-in MCP tools, got %d", len(toolsResp.Result.Tools))
	}

	// 5. Unknown method returns JSON-RPC -32601
	recUnknown := callMCP(`{"jsonrpc":"2.0","id":3,"method":"resources/nonexistent"}`)
	var errResp struct {
		Error struct {
			Code int `json:"code"`
		} `json:"error"`
	}
	_ = json.Unmarshal(recUnknown.Body.Bytes(), &errResp)
	if errResp.Error.Code != -32601 {
		t.Fatalf("expected JSON-RPC -32601, got %+v", errResp)
	}

	// 6. GET /api/v1/mcp discovery metadata returns 200 with 5 tools
	reqGet := httptest.NewRequest(http.MethodGet, "/api/v1/mcp", nil)
	reqGet.Header.Set("Authorization", "Bearer "+tok)
	recGet := httptest.NewRecorder()
	s.handleBuiltInMCPInfo(recGet, reqGet)
	if recGet.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/v1/mcp, got %d", recGet.Code)
	}
}
