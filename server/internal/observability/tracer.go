package observability

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/cloudwego/eino/callbacks"
	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.26.0"
	"go.opentelemetry.io/otel/trace"
)

// SpanRecord is persisted to PostgreSQL traces.spans and exported to OTLP / Langfuse.
type SpanRecord struct {
	ID               string `json:"id"`
	Kind             string `json:"kind"` // USER | SYSTEM | LLM | TOOL | MCP | APPROVAL
	Name             string `json:"name"`
	StartMs          int    `json:"start_ms"`
	DurationMs       int    `json:"duration_ms"`
	Status           string `json:"status"`
	Input            string `json:"input"`
	Output           string `json:"output"`
	Model            string `json:"model,omitempty"`
	PromptTokens     int    `json:"prompt_tokens,omitempty"`
	CompletionTokens int    `json:"completion_tokens,omitempty"`
	CachedTokens     int    `json:"cached_tokens,omitempty"`
	TotalTokens      int    `json:"total_tokens,omitempty"`
}

// TracePayload represents a complete agent execution trace ready for PG & external exporters.
type TracePayload struct {
	TraceID          string
	SessionID        string
	AgentID          string
	AgentName        string
	VersionTag       string
	UserID           string
	Channel          string
	ModelID          string
	InputText        string
	OutputText       string
	Status           string
	StartTime        time.Time
	DurationMs       int
	FirstTokenMs     int
	PromptTokens     int
	CompletionTokens int
	CachedTokens     int
	TotalTokens      int
	CostUSD          float64
	CostCredits      float64
	Spans            []SpanRecord
}

// Settings holds runtime-configurable OTLP (Jaeger/Phoenix/Tempo) and Langfuse exporters.
type Settings struct {
	OTLPEnabled       bool   `json:"otlp_enabled"`
	OTLPEndpoint      string `json:"otlp_endpoint"`
	OTLPServiceName   string `json:"otlp_service_name"`
	LangfuseEnabled   bool   `json:"langfuse_enabled"`
	LangfuseHost      string `json:"langfuse_host"`
	LangfusePublicKey string `json:"langfuse_public_key"`
	LangfuseSecretKey string `json:"langfuse_secret_key"`
}

// RunRecorder collects real millisecond-accurate CloudWeGo Eino Callback spans for a single agent run.
type RunRecorder struct {
	mu           sync.Mutex
	streamWG     sync.WaitGroup
	traceStart   time.Time
	firstTokenMs int
	spans        []SpanRecord
	inflight     map[string]time.Time
	promptToks   int
	compToks     int
	cachedToks   int
	totalToks    int
	seq          int
}

func NewRunRecorder(prompt, systemPrompt string) *RunRecorder {
	now := time.Now()
	return &RunRecorder{
		traceStart: now,
		inflight:   make(map[string]time.Time),
		spans: []SpanRecord{
			{ID: "sp-user", Kind: "USER", Name: "user.input", StartMs: 0, DurationMs: 1, Status: "ok", Input: prompt},
			{ID: "sp-sys", Kind: "SYSTEM", Name: "agent.system_prompt", StartMs: 1, DurationMs: 1, Status: "ok", Input: truncateStr(systemPrompt, 1200)},
		},
	}
}

func (r *RunRecorder) StartTime() time.Time { return r.traceStart }

func (r *RunRecorder) MarkFirstToken() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.firstTokenMs == 0 {
		r.firstTokenMs = max(1, int(time.Since(r.traceStart).Milliseconds()))
	}
}

func (r *RunRecorder) RecordUsage(promptToks, compToks, cachedToks, totalToks int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if totalToks == 0 && (promptToks > 0 || compToks > 0) {
		totalToks = promptToks + compToks
	}
	r.promptToks += promptToks
	r.compToks += compToks
	r.cachedToks += cachedToks
	r.totalToks += totalToks
}

func (r *RunRecorder) AddSpan(sp SpanRecord) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if sp.ID == "" {
		r.seq++
		sp.ID = fmt.Sprintf("sp-%d", r.seq)
	}
	r.spans = append(r.spans, sp)
}

func (r *RunRecorder) BeginSpan(kind, name, input string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.seq++
	startMs := int(time.Since(r.traceStart).Milliseconds())
	r.spans = append(r.spans, SpanRecord{
		ID:      fmt.Sprintf("sp-%d", r.seq),
		Kind:    kind,
		Name:    name,
		StartMs: startMs,
		Status:  "running",
		Input:   truncateStr(input, 4000),
	})
	return len(r.spans) - 1
}

func (r *RunRecorder) EndSpan(idx int, status, output string, modelID string, pTok, cTok, cacheTok int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if idx < 0 || idx >= len(r.spans) {
		return
	}
	dur := int(time.Since(r.traceStart).Milliseconds()) - r.spans[idx].StartMs
	if dur < 1 {
		dur = 1
	}
	r.spans[idx].DurationMs = dur
	r.spans[idx].Status = status
	r.spans[idx].Output = truncateStr(output, 4000)
	r.spans[idx].Model = modelID
	r.spans[idx].PromptTokens = pTok
	r.spans[idx].CompletionTokens = cTok
	r.spans[idx].CachedTokens = cacheTok
	r.spans[idx].TotalTokens = pTok + cTok
	// Sub-agent LLM turns run outside the parent Eino callback handler, so roll their usage into trace & billing totals here.
	if r.spans[idx].Kind == "SUBAGENT" && (pTok > 0 || cTok > 0) {
		r.promptToks += pTok
		r.compToks += cTok
		r.cachedToks += cacheTok
		r.totalToks += pTok + cTok
	}
}

func (r *RunRecorder) Snapshot() (spans []SpanRecord, durMs, ttftMs, promptToks, compToks, cachedToks, totalToks int) {
	r.streamWG.Wait()
	r.mu.Lock()
	defer r.mu.Unlock()
	cp := make([]SpanRecord, len(r.spans))
	copy(cp, r.spans)
	durMs = max(1, int(time.Since(r.traceStart).Milliseconds()))
	ttftMs = r.firstTokenMs
	if ttftMs == 0 {
		ttftMs = durMs
	}
	return cp, durMs, ttftMs, r.promptToks, r.compToks, r.cachedToks, r.totalToks
}

// EinoCallbackHandler returns a genuine CloudWeGo Eino callbacks.Handler that instruments
// Eino ChatModel invocations via OnStart / OnEnd / OnError lifecycle hooks.
func (r *RunRecorder) EinoCallbackHandler(modelID string) callbacks.Handler {
	type ctxKey struct{}
	return callbacks.NewHandlerBuilder().
		OnStartFn(func(ctx context.Context, info *callbacks.RunInfo, input callbacks.CallbackInput) context.Context {
			if info == nil {
				return ctx
			}
			inSummary := ""
			if cbIn := model.ConvCallbackInput(input); cbIn != nil && len(cbIn.Messages) > 0 {
				last := cbIn.Messages[len(cbIn.Messages)-1]
				inSummary = fmt.Sprintf("[%d msgs] last(%s): %s", len(cbIn.Messages), last.Role, truncateStr(last.Content, 800))
			} else {
				inSummary = fmt.Sprintf("component=%s type=%s", info.Component, info.Type)
			}
			idx := r.BeginSpan("LLM", fmt.Sprintf("eino.%s (%s)", info.Name, modelID), inSummary)
			return context.WithValue(ctx, ctxKey{}, idx)
		}).
		OnEndFn(func(ctx context.Context, info *callbacks.RunInfo, output callbacks.CallbackOutput) context.Context {
			idx, ok := ctx.Value(ctxKey{}).(int)
			if !ok {
				return ctx
			}
			outSummary := ""
			var pTok, cTok, cacheTok int
			if cbOut := model.ConvCallbackOutput(output); cbOut != nil {
				if cbOut.Message != nil {
					outSummary = cbOut.Message.Content
					if outSummary == "" && len(cbOut.Message.ToolCalls) > 0 {
						names := make([]string, 0, len(cbOut.Message.ToolCalls))
						for _, tc := range cbOut.Message.ToolCalls {
							names = append(names, tc.Function.Name)
						}
						outSummary = "tool_calls: " + strings.Join(names, ", ")
					}
					if strings.TrimSpace(cbOut.Message.ReasoningContent) != "" {
						outSummary = "[Reasoning] " + cbOut.Message.ReasoningContent + "\n\n" + outSummary
					}
				}
				if cbOut.TokenUsage != nil {
					pTok = cbOut.TokenUsage.PromptTokens
					cTok = cbOut.TokenUsage.CompletionTokens
					cacheTok = cbOut.TokenUsage.PromptTokenDetails.CachedTokens
					r.RecordUsage(pTok, cTok, cacheTok, cbOut.TokenUsage.TotalTokens)
				}
			}
			r.MarkFirstToken()
			r.EndSpan(idx, "ok", outSummary, modelID, pTok, cTok, cacheTok)
			return ctx
		}).
		OnEndWithStreamOutputFn(func(ctx context.Context, info *callbacks.RunInfo, output *schema.StreamReader[callbacks.CallbackOutput]) context.Context {
			idx, ok := ctx.Value(ctxKey{}).(int)
			r.streamWG.Add(1)
			go func() {
				defer r.streamWG.Done()
				defer output.Close()
				var outBuf, reasonBuf strings.Builder
				var toolNames []string
				var pTok, cTok, cacheTok, totTok int
				for {
					chunk, err := output.Recv()
					if errors.Is(err, io.EOF) {
						break
					}
					if err != nil {
						if ok {
							r.EndSpan(idx, "error", err.Error(), modelID, pTok, cTok, cacheTok)
						}
						return
					}
					if cbOut := model.ConvCallbackOutput(chunk); cbOut != nil {
						if cbOut.Message != nil {
							if cbOut.Message.Content != "" {
								r.MarkFirstToken()
								outBuf.WriteString(cbOut.Message.Content)
							}
							if cbOut.Message.ReasoningContent != "" {
								r.MarkFirstToken()
								reasonBuf.WriteString(cbOut.Message.ReasoningContent)
							}
							for _, tc := range cbOut.Message.ToolCalls {
								if tc.Function.Name != "" {
									toolNames = append(toolNames, tc.Function.Name)
								}
							}
						}
						if cbOut.TokenUsage != nil {
							if cbOut.TokenUsage.PromptTokens > pTok {
								pTok = cbOut.TokenUsage.PromptTokens
							}
							if cbOut.TokenUsage.CompletionTokens > cTok {
								cTok = cbOut.TokenUsage.CompletionTokens
							}
							if cbOut.TokenUsage.PromptTokenDetails.CachedTokens > cacheTok {
								cacheTok = cbOut.TokenUsage.PromptTokenDetails.CachedTokens
							}
							if cbOut.TokenUsage.TotalTokens > totTok {
								totTok = cbOut.TokenUsage.TotalTokens
							}
						}
					}
				}
				if totTok > 0 || pTok > 0 || cTok > 0 {
					r.RecordUsage(pTok, cTok, cacheTok, max(totTok, pTok+cTok))
				}
				if ok {
					outSummary := outBuf.String()
					if outSummary == "" && len(toolNames) > 0 {
						outSummary = "tool_calls: " + strings.Join(toolNames, ", ")
					}
					if reasonBuf.Len() > 0 {
						outSummary = "[Reasoning] " + reasonBuf.String() + "\n\n" + outSummary
					}
					r.EndSpan(idx, "ok", outSummary, modelID, pTok, cTok, cacheTok)
				}
			}()
			return ctx
		}).
		OnErrorFn(func(ctx context.Context, info *callbacks.RunInfo, err error) context.Context {
			idx, ok := ctx.Value(ctxKey{}).(int)
			if !ok {
				return ctx
			}
			r.EndSpan(idx, "error", err.Error(), modelID, 0, 0, 0)
			return ctx
		}).
		Build()
}

// Exporter dispatches traces asynchronously to self-hosted OTLP (Jaeger/Phoenix/Tempo) and Langfuse.
type Exporter struct {
	store *db.Store
	http  *http.Client
}

func NewExporter(store *db.Store) *Exporter {
	return &Exporter{
		store: store,
		http:  &http.Client{Timeout: 8 * time.Second},
	}
}

func (e *Exporter) LoadSettings(ctx context.Context) Settings {
	def := Settings{
		OTLPEnabled:     false,
		OTLPEndpoint:    "http://127.0.0.1:4318",
		OTLPServiceName: "corpdock-server",
		LangfuseEnabled: false,
		LangfuseHost:    "http://127.0.0.1:3000",
	}
	if e == nil || e.store == nil {
		return def
	}
	var raw json.RawMessage
	if err := e.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='observability'`).Scan(&raw); err == nil {
		_ = json.Unmarshal(raw, &def)
	}
	return def
}

// ExportAsync sends the trace to any enabled external observability backend without blocking chat responses.
func (e *Exporter) ExportAsync(p TracePayload) {
	if e == nil || e.store == nil {
		return
	}
	go func() {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[observability] recovered panic in ExportAsync (trace=%s): %v", p.TraceID, rec)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cfg := e.LoadSettings(ctx)
		if cfg.OTLPEnabled && strings.TrimSpace(cfg.OTLPEndpoint) != "" {
			_ = e.exportOTLP(ctx, cfg, p)
		}
		if cfg.LangfuseEnabled && strings.TrimSpace(cfg.LangfuseHost) != "" && cfg.LangfusePublicKey != "" && cfg.LangfuseSecretKey != "" {
			_ = e.exportLangfuse(ctx, cfg, p)
		}
	}()
}

// TestConnection actively verifies reachability of OTLP or Langfuse endpoints.
func (e *Exporter) TestConnection(ctx context.Context, cfg Settings) map[string]any {
	res := map[string]any{}
	if cfg.OTLPEnabled && cfg.OTLPEndpoint != "" {
		err := e.exportOTLP(ctx, cfg, TracePayload{
			TraceID:    "trc-ping-" + uuid.NewString()[:6],
			SessionID:  "sess-ping",
			AgentID:    "corpdock-health",
			AgentName:  "CorpDock Connectivity Check",
			UserID:     "user-admin",
			ModelID:    "ping",
			Status:     "success",
			StartTime:  time.Now(),
			DurationMs: 12,
			Spans:      []SpanRecord{{ID: "sp-ping", Kind: "SYSTEM", Name: "otlp.ping", StartMs: 0, DurationMs: 12, Status: "ok", Output: "pong"}},
		})
		if err != nil {
			res["otlp"] = map[string]any{"ok": false, "error": err.Error()}
		} else {
			res["otlp"] = map[string]any{"ok": true, "message": "OTLP Trace 已成功推送至 " + cfg.OTLPEndpoint}
		}
	}
	if cfg.LangfuseEnabled && cfg.LangfuseHost != "" {
		err := e.exportLangfuse(ctx, cfg, TracePayload{
			TraceID:    "trc-ping-" + uuid.NewString()[:6],
			SessionID:  "sess-ping",
			AgentID:    "corpdock-health",
			AgentName:  "CorpDock Connectivity Check",
			UserID:     "user-admin",
			ModelID:    "ping",
			InputText:  "ping",
			OutputText: "pong",
			Status:     "success",
			StartTime:  time.Now(),
			DurationMs: 10,
		})
		if err != nil {
			res["langfuse"] = map[string]any{"ok": false, "error": err.Error()}
		} else {
			res["langfuse"] = map[string]any{"ok": true, "message": "Langfuse Ingestion 连通成功 (" + cfg.LangfuseHost + ")"}
		}
	}
	return res
}

func (e *Exporter) exportOTLP(ctx context.Context, cfg Settings, p TracePayload) error {
	endpoint := strings.TrimRight(strings.TrimSpace(cfg.OTLPEndpoint), "/")
	targetURL := endpoint
	if !strings.HasSuffix(strings.ToLower(targetURL), "/v1/traces") {
		targetURL += "/v1/traces"
	}
	opts := []otlptracehttp.Option{otlptracehttp.WithEndpointURL(targetURL)}
	if strings.HasPrefix(endpoint, "http://") {
		opts = append(opts, otlptracehttp.WithInsecure())
	}
	exp, err := otlptracehttp.New(ctx, opts...)
	if err != nil {
		return err
	}
	svcName := cfg.OTLPServiceName
	if svcName == "" {
		svcName = "corpdock-server"
	}
	res, _ := resource.Merge(
		resource.Default(),
		resource.NewWithAttributes(semconv.SchemaURL, semconv.ServiceName(svcName)),
	)
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithSyncer(exp),
		sdktrace.WithResource(res),
	)
	defer func() { _ = tp.Shutdown(ctx) }()

	tracer := tp.Tracer("corpdock.eino")
	rootCtx, rootSpan := tracer.Start(ctx, fmt.Sprintf("agent.run:%s", p.AgentName),
		trace.WithTimestamp(p.StartTime),
		trace.WithAttributes(
			attribute.String("corpdock.trace_id", p.TraceID),
			attribute.String("corpdock.session_id", p.SessionID),
			attribute.String("corpdock.agent_id", p.AgentID),
			attribute.String("corpdock.version", p.VersionTag),
			attribute.String("corpdock.user_id", p.UserID),
			attribute.String("corpdock.channel", p.Channel),
			attribute.String("gen_ai.request.model", p.ModelID),
			attribute.Int("gen_ai.usage.input_tokens", p.PromptTokens),
			attribute.Int("gen_ai.usage.output_tokens", p.CompletionTokens),
			attribute.Float64("corpdock.cost_usd", p.CostUSD),
			attribute.Float64("corpdock.cost_credits", p.CostCredits),
		),
	)
	for _, sp := range p.Spans {
		sStart := p.StartTime.Add(time.Duration(sp.StartMs) * time.Millisecond)
		sEnd := sStart.Add(time.Duration(max(1, sp.DurationMs)) * time.Millisecond)
		_, child := tracer.Start(rootCtx, fmt.Sprintf("%s:%s", sp.Kind, sp.Name),
			trace.WithTimestamp(sStart),
			trace.WithAttributes(
				attribute.String("span.kind", sp.Kind),
				attribute.String("input.value", truncateStr(sp.Input, 1000)),
				attribute.String("output.value", truncateStr(sp.Output, 1000)),
				attribute.Int("gen_ai.usage.input_tokens", sp.PromptTokens),
				attribute.Int("gen_ai.usage.output_tokens", sp.CompletionTokens),
			),
		)
		if sp.Status == "error" {
			child.SetStatus(codes.Error, truncateStr(sp.Output, 300))
		}
		child.End(trace.WithTimestamp(sEnd))
	}
	if p.Status == "error" {
		rootSpan.SetStatus(codes.Error, truncateStr(p.OutputText, 300))
	}
	rootSpan.End(trace.WithTimestamp(p.StartTime.Add(time.Duration(max(1, p.DurationMs)) * time.Millisecond)))
	return tp.ForceFlush(ctx)
}

// exportLangfuse pushes standard Langfuse /api/public/ingestion batch events (compatible with self-hosted Langfuse v2 & v3).
func (e *Exporter) exportLangfuse(ctx context.Context, cfg Settings, p TracePayload) error {
	nowStr := p.StartTime.UTC().Format(time.RFC3339Nano)
	batch := []map[string]any{
		{
			"id":        uuid.NewString(),
			"timestamp": nowStr,
			"type":      "trace-create",
			"body": map[string]any{
				"id":        p.TraceID,
				"name":      p.AgentName,
				"userId":    p.UserID,
				"sessionId": p.SessionID,
				"input":     p.InputText,
				"output":    p.OutputText,
				"metadata": map[string]any{
					"agent_id":     p.AgentID,
					"version":      p.VersionTag,
					"channel":      p.Channel,
					"model":        p.ModelID,
					"cost_usd":     p.CostUSD,
					"cost_credits": p.CostCredits,
				},
			},
		},
	}
	for _, sp := range p.Spans {
		sStart := p.StartTime.Add(time.Duration(sp.StartMs) * time.Millisecond).UTC().Format(time.RFC3339Nano)
		sEnd := p.StartTime.Add(time.Duration(sp.StartMs+max(1, sp.DurationMs)) * time.Millisecond).UTC().Format(time.RFC3339Nano)
		evType := "span-create"
		body := map[string]any{
			"id":        p.TraceID + "-" + sp.ID,
			"traceId":   p.TraceID,
			"name":      sp.Name,
			"startTime": sStart,
			"endTime":   sEnd,
			"input":     sp.Input,
			"output":    sp.Output,
			"level":     "DEFAULT",
		}
		if sp.Status == "error" {
			body["level"] = "ERROR"
		}
		if sp.Kind == "LLM" {
			evType = "generation-create"
			body["model"] = p.ModelID
			body["usage"] = map[string]any{
				"input":  sp.PromptTokens,
				"output": sp.CompletionTokens,
				"total":  sp.TotalTokens,
			}
		}
		batch = append(batch, map[string]any{
			"id":        uuid.NewString(),
			"timestamp": sStart,
			"type":      evType,
			"body":      body,
		})
	}
	payload, _ := json.Marshal(map[string]any{"batch": batch})
	lfHost := strings.TrimRight(strings.TrimSpace(cfg.LangfuseHost), "/")
	url := lfHost
	if !strings.HasSuffix(strings.ToLower(url), "/api/public/ingestion") {
		url += "/api/public/ingestion"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	auth := base64.StdEncoding.EncodeToString([]byte(cfg.LangfusePublicKey + ":" + cfg.LangfuseSecretKey))
	req.Header.Set("Authorization", "Basic "+auth)
	resp, err := e.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("langfuse ingestion HTTP %d", resp.StatusCode)
	}
	return nil
}

func truncateStr(s string, maxRunes int) string {
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "...(truncated)"
}
