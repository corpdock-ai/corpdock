package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestIsKeylessLocalModelURL(t *testing.T) {
	yes := []string{
		"http://host.docker.internal:11434/v1",
		"http://localhost:11434/v1",
		"http://127.0.0.1:8000/v1",
		"http://192.168.2.50:11434/v1",
	}
	for _, u := range yes {
		if !isKeylessLocalModelURL(u) {
			t.Fatalf("expected %q to allow keyless local probe", u)
		}
	}
	no := []string{
		"https://api.openai.com/v1",
		"https://api.deepseek.com/v1",
		"https://dashscope.aliyuncs.com/compatible-mode/v1",
	}
	for _, u := range no {
		if isKeylessLocalModelURL(u) {
			t.Fatalf("expected remote URL %q to require API key", u)
		}
	}
}

func TestHandleProbeModel_SSRFAndLocalMock(t *testing.T) {
	s := &Server{}

	// 1. SSRF cloud metadata & internal RustFS must be rejected with 400
	for _, bad := range []string{"http://169.254.169.254/v1", "http://corpdock-rustfs:9000/v1"} {
		raw, _ := json.Marshal(map[string]string{
			"base_url":   bad,
			"model_id":   "test-model",
			"model_type": "chat",
		})
		rec := httptest.NewRecorder()
		s.handleProbeModel(rec, httptest.NewRequest(http.MethodPost, "/api/v1/models/probe", bytes.NewReader(raw)))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 SSRF block for %s, got %d (%s)", bad, rec.Code, rec.Body.String())
		}
	}

	// 2. Local OpenAI-compatible mock server (simulating keyless Ollama) succeeds without API key
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": "chatcmpl-mock", "choices": []any{}})
	}))
	defer mock.Close()

	raw, _ := json.Marshal(map[string]string{
		"base_url":   mock.URL + "/v1",
		"model_id":   "qwen3:14b",
		"model_type": "chat",
	})
	rec := httptest.NewRecorder()
	s.handleProbeModel(rec, httptest.NewRequest(http.MethodPost, "/api/v1/models/probe", bytes.NewReader(raw)))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for local mock probe, got %d (%s)", rec.Code, rec.Body.String())
	}
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if ok, _ := out["ok"].(bool); !ok {
		t.Fatalf("expected ok=true, got %+v", out)
	}
}
