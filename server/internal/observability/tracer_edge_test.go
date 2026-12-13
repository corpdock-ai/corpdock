package observability

import (
	"context"
	"errors"
	"io"
	"testing"

	"github.com/cloudwego/eino/callbacks"
	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
)

func TestExporterNilStoreAndEinoCallbackLifecycle(t *testing.T) {
	exp := NewExporter(nil)
	cfg := exp.LoadSettings(context.Background())
	if cfg.OTLPServiceName != "corpdock-server" || cfg.OTLPEnabled {
		t.Fatalf("unexpected default settings: %+v", cfg)
	}
	// ExportAsync with nil store must safely no-op
	exp.ExportAsync(TracePayload{TraceID: "trc-nil"})

	// Exercise EinoCallbackHandler OnStart -> OnEnd (tool calls + reasoning + usage), OnEndWithStreamOutput, and OnError
	rec := NewRunRecorder("请核对华东区报销标准", "你是企业制度合规助手")
	h := rec.EinoCallbackHandler("deepseek-v4.1-flash")

	info := &callbacks.RunInfo{Name: "ChatModel", Component: "ChatModel", Type: "OpenAI"}
	in := &model.CallbackInput{
		Messages: []*schema.Message{{Role: schema.User, Content: "请核对华东区报销标准"}},
	}
	ctx := h.OnStart(context.Background(), info, in)
	// Nil info OnStart no-op
	_ = h.OnStart(context.Background(), nil, in)

	out := &model.CallbackOutput{
		Message: &schema.Message{
			Role:             schema.Assistant,
			ReasoningContent: "先查询制度库",
			ToolCalls:        []schema.ToolCall{{Function: schema.FunctionCall{Name: "kb_search"}}},
		},
		TokenUsage: &model.TokenUsage{
			PromptTokens:       120,
			CompletionTokens:   30,
			TotalTokens:        150,
			PromptTokenDetails: model.PromptTokenDetails{CachedTokens: 40},
		},
	}
	h.OnEnd(ctx, info, out)

	// Streaming callback path
	ctx2 := h.OnStart(context.Background(), info, "plain-input")
	sr, sw := schema.Pipe[callbacks.CallbackOutput](2)
	sw.Send(&model.CallbackOutput{
		Message:    &schema.Message{Role: schema.Assistant, Content: "最终答复", ReasoningContent: "推理片段"},
		TokenUsage: &model.TokenUsage{PromptTokens: 10, CompletionTokens: 5, TotalTokens: 15},
	}, nil)
	sw.Send(nil, io.EOF)
	sw.Close()
	h.OnEndWithStreamOutput(ctx2, info, sr)

	// Error callback path
	ctx3 := h.OnStart(context.Background(), info, in)
	h.OnError(ctx3, info, errors.New("upstream 503"))

	spans, _, _, _, _, _, totalToks := rec.Snapshot()
	if len(spans) < 5 {
		t.Fatalf("expected >= 5 recorded spans (2 root + OnEnd + Stream + OnError), got %d", len(spans))
	}
	if totalToks < 150 {
		t.Fatalf("expected recorded tokens >= 150, got %d", totalToks)
	}
}
