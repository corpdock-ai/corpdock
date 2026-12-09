package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func newTestHandler() http.Handler {
	reg := core.NewRegistry()
	reg.Agent = &drivers.EinoAgentStub{}
	reg.Sandbox = &drivers.DockerSandboxStub{}
	reg.Knowledge = &drivers.PGVectorStub{}
	reg.Parser = &drivers.MarkItDownStub{}
	reg.Embedding = &drivers.OpenAIEmbeddingStub{}
	return NewServer(config.Load(), nil, crypto.NewVault("test"), reg, nil, nil, nil)
}

func TestHealthAndDriversEndpoints(t *testing.T) {
	h := newTestHandler()

	// 1. GET /api/v1/health
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}

	// 2. GET /api/v1/system/drivers
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/system/drivers", nil)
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
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on empty prompt, got %d", rec3.Code)
	}
}
