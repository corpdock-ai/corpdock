package observability

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRunRecorderLifecycleAndTruncate(t *testing.T) {
	c := NewRunRecorder("差旅住宿上限", "你是企业合规助手")
	if c.StartTime().IsZero() {
		t.Fatalf("expected non-zero start time")
	}
	c.MarkFirstToken()
	idx := c.BeginSpan("TOOL", "kb_search", "差旅住宿上限")
	time.Sleep(2 * time.Millisecond)
	c.EndSpan(idx, "ok", "一线城市 550 元/晚", "deepseek-v4.1-flash", 120, 45, 0)
	c.AddSpan(SpanRecord{Kind: "LLM", Name: "deepseek-v4.1-flash", StartMs: 5, DurationMs: 20, Status: "ok", PromptTokens: 100, CompletionTokens: 50, TotalTokens: 150})
	c.RecordUsage(100, 50, 10, 0)

	spans, dur, ttft, pt, ct, cached, total := c.Snapshot()
	if len(spans) != 4 {
		t.Fatalf("expected 4 spans (user, sys, tool, llm), got %d", len(spans))
	}
	if pt != 100 || ct != 50 || cached != 10 || total != 150 {
		t.Fatalf("unexpected usage: prompt=%d completion=%d cached=%d total=%d", pt, ct, cached, total)
	}
	if dur < 1 || ttft < 1 {
		t.Fatalf("expected positive dur/ttft, got dur=%d ttft=%d", dur, ttft)
	}

	// Chinese rune truncation must not split multibyte UTF-8 characters
	got := truncateStr("企业制度合规审计报告", 4)
	if got != "企业制度...(truncated)" {
		t.Fatalf("unexpected truncateStr: %q", got)
	}
	if truncateStr("短文本", 10) != "短文本" {
		t.Fatalf("short string should not be truncated")
	}
}

func TestExporterOTLPAndLangfuseLiveMock(t *testing.T) {
	var otlpHits atomic.Int32
	var otlpPath string
	otlpSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		otlpPath = r.URL.Path
		otlpHits.Add(1)
		_, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer otlpSrv.Close()

	var lfAuth, lfPath string
	var lfBatchCount int
	lfSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lfPath = r.URL.Path
		lfAuth = r.Header.Get("Authorization")
		var payload struct {
			Batch []map[string]any `json:"batch"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err == nil {
			lfBatchCount = len(payload.Batch)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"successes":[]}`))
	}))
	defer lfSrv.Close()

	exp := NewExporter(nil)
	defCfg := exp.LoadSettings(context.Background())
	if defCfg.OTLPServiceName != "corpdock-server" {
		t.Fatalf("unexpected default service name: %q", defCfg.OTLPServiceName)
	}

	// Ensure ExportAsync safely no-ops when store is nil
	exp.ExportAsync(TracePayload{TraceID: "trc-noop"})

	// Test OTLP with endpoint ALREADY containing /v1/traces (must not double-append!)
	cfg := Settings{
		OTLPEnabled:       true,
		OTLPEndpoint:      otlpSrv.URL + "/v1/traces",
		OTLPServiceName:   "corpdock-test",
		LangfuseEnabled:   true,
		LangfuseHost:      lfSrv.URL,
		LangfusePublicKey: "pk-test",
		LangfuseSecretKey: "sk-test",
	}

	payload := TracePayload{
		TraceID:          "trc-e2e-001",
		SessionID:        "sess-1",
		AgentID:          "agent-1",
		AgentName:        "财务合规助手",
		VersionTag:       "v1.0.0",
		UserID:           "user-admin",
		Channel:          "web",
		ModelID:          "deepseek-v4.1-flash",
		InputText:        "查报销标准",
		OutputText:       "一线城市 550 元/晚",
		Status:           "error",
		PromptTokens:     200,
		CompletionTokens: 80,
		CostUSD:          0.001,
		CostCredits:      0.1,
		StartTime:        time.Now().Add(-50 * time.Millisecond),
		DurationMs:       50,
		Spans: []SpanRecord{
			{ID: "sp1", Kind: "LLM", Name: "chat.completion", StartMs: 0, DurationMs: 30, Status: "ok", PromptTokens: 200, CompletionTokens: 80, TotalTokens: 280},
			{ID: "sp2", Kind: "TOOL", Name: "kb_search", StartMs: 30, DurationMs: 15, Status: "error", Output: "timeout"},
		},
	}

	if err := exp.exportOTLP(context.Background(), cfg, payload); err != nil {
		t.Fatalf("exportOTLP failed: %v", err)
	}
	if otlpHits.Load() == 0 || otlpPath != "/v1/traces" {
		t.Fatalf("expected OTLP POST to /v1/traces, got hits=%d path=%q", otlpHits.Load(), otlpPath)
	}

	if err := exp.exportLangfuse(context.Background(), cfg, payload); err != nil {
		t.Fatalf("exportLangfuse failed: %v", err)
	}
	wantAuth := "Basic " + base64.StdEncoding.EncodeToString([]byte("pk-test:sk-test"))
	if lfPath != "/api/public/ingestion" || lfAuth != wantAuth || lfBatchCount != 3 {
		t.Fatalf("unexpected Langfuse request: path=%q authMatch=%v batch=%d", lfPath, lfAuth == wantAuth, lfBatchCount)
	}

	// TestConnection full round-trip
	res := exp.TestConnection(context.Background(), cfg)
	otlpRes, _ := res["otlp"].(map[string]any)
	lfRes, _ := res["langfuse"].(map[string]any)
	if otlpRes["ok"] != true || lfRes["ok"] != true {
		t.Fatalf("expected both OTLP & Langfuse TestConnection ok, got %+v", res)
	}

	// TestConnection failure branch on 500 server
	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer failSrv.Close()
	failRes := exp.TestConnection(context.Background(), Settings{
		LangfuseEnabled:   true,
		LangfuseHost:      failSrv.URL,
		LangfusePublicKey: "pk",
		LangfuseSecretKey: "sk",
	})
	lfFail, _ := failRes["langfuse"].(map[string]any)
	if lfFail["ok"] != false || !strings.Contains(lfFail["error"].(string), "500") {
		t.Fatalf("expected Langfuse 500 error, got %+v", failRes)
	}
}
