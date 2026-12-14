package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func newTestHandler() (http.Handler, string) {
	reg := core.NewRegistry()
	reg.Agent = &drivers.EinoAgentStub{}
	reg.Sandbox = &drivers.DockerSandboxStub{}
	reg.Knowledge = &drivers.PGVectorStub{}
	reg.Parser = &drivers.MarkItDownStub{}
	reg.Embedding = &drivers.OpenAIEmbeddingStub{}
	cfg := config.Load()
	tok, _ := SignPrincipalToken(cfg.MasterKey, "user-admin", "super_admin", "dept-root", time.Hour)
	return NewServer(cfg, nil, crypto.NewVault("test"), reg, nil, nil, nil), tok
}

func TestHealthAndDriversEndpoints(t *testing.T) {
	h, tok := newTestHandler()

	// 1. GET /api/v1/health (public)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}

	// 2a. GET /api/v1/system/drivers without token -> 401 (strict default auth)
	reqUnauth := httptest.NewRequest(http.MethodGet, "/api/v1/system/drivers", nil)
	recUnauth := httptest.NewRecorder()
	h.ServeHTTP(recUnauth, reqUnauth)
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", recUnauth.Code)
	}

	// 2b. GET /api/v1/system/drivers with valid JWT -> 200
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/system/drivers", nil)
	req2.Header.Set("Authorization", "Bearer "+tok)
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec2.Code)
	}
	var resp map[string]any
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if resp["architecture"] != "brain-outside-sandbox" {
		t.Fatalf("unexpected architecture: %v", resp["architecture"])
	}

	// 3. POST /api/v1/chat/stream validation (empty prompt -> 400)
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/chat/stream", strings.NewReader(`{}`))
	req3.Header.Set("Authorization", "Bearer "+tok)
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on empty prompt, got %d", rec3.Code)
	}
}
