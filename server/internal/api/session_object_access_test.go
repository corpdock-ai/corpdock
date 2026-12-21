package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

type sessionObjectCaptureAgent struct {
	core.AgentEngine
	request core.RunRequest
}

func (a *sessionObjectCaptureAgent) Run(_ context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	a.request = req
	return nil, errors.New("captured sanitized request")
}

func TestChatStreamOnlyPassesOwnedImageKeysAndURLs(t *testing.T) {
	agent := &sessionObjectCaptureAgent{}
	srv := &Server{registry: &core.Registry{Agent: agent}}
	body := `{"session_id":"sess-a","prompt":"check images","image_keys":["artifacts/private/report.png","chat-images/sess-a/nested/photo.png","chat-images/sess-a/my photo.png"],"image_urls":["https://example.invalid/track","/api/v1/storage/download?key=chat-images/sess-b/private.png&inline=1"]}`
	r := httptest.NewRequest(http.MethodPost, "/api/v1/chat/stream", strings.NewReader(body))
	r = r.WithContext(context.WithValue(r.Context(), principalCtxKey{}, RequestPrincipal{UserID: "user-admin", Role: "super_admin"}))
	srv.handleChatStream(httptest.NewRecorder(), r)
	got := agent.request
	if len(got.ImageKeys) != 1 || got.ImageKeys[0] != "chat-images/sess-a/my photo.png" {
		t.Fatalf("unexpected image input: %v", got.ImageKeys)
	}
	if len(got.ImageURLs) != 1 || got.ImageURLs[0] != "/api/v1/storage/download?key=chat-images%2Fsess-a%2Fmy+photo.png&inline=1" {
		t.Fatalf("unexpected image metadata URLs: %v", got.ImageURLs)
	}
}
