package observability

import (
	"context"
	"testing"

	"github.com/cloudwego/eino/callbacks"
	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
)

func TestRunRecorderStreamCallbackAccountingAndRaceSafety(t *testing.T) {
	rec := NewRunRecorder("测试流式 SSE 对话", "你是企业制度助手")
	handler := rec.EinoCallbackHandler("deepseek-v4-flash-0731")
	info := &callbacks.RunInfo{
		Name:      "ChatModel",
		Type:      "OpenAI",
		Component: "ChatModel",
	}

	ctx := handler.OnStart(context.Background(), info, &model.CallbackInput{
		Messages: []*schema.Message{schema.UserMessage("测试流式 SSE 对话")},
	})

	sr, sw := schema.Pipe[callbacks.CallbackOutput](8)
	ctx = handler.OnEndWithStreamOutput(ctx, info, sr)

	// Emit reasoning delta, content deltas, and final usage frame asynchronously
	sw.Send(&model.CallbackOutput{
		Message: &schema.Message{Role: schema.Assistant, ReasoningContent: "先核查制度条款"},
	}, nil)
	sw.Send(&model.CallbackOutput{
		Message: &schema.Message{Role: schema.Assistant, Content: "一线城市住宿上限为 "},
	}, nil)
	sw.Send(&model.CallbackOutput{
		Message: &schema.Message{Role: schema.Assistant, Content: "550 元/晚。"},
		TokenUsage: &model.TokenUsage{
			PromptTokens:     120,
			CompletionTokens: 28,
			TotalTokens:      148,
			PromptTokenDetails: model.PromptTokenDetails{
				CachedTokens: 40,
			},
		},
	}, nil)
	sw.Close()

	// Snapshot must wait on streamWG so no race and exact token counts are present
	spans, durMs, ttftMs, pTok, cTok, cacheTok, totTok := rec.Snapshot()
	if durMs < 1 || ttftMs < 1 {
		t.Fatalf("expected positive durMs (%d) and ttftMs (%d)", durMs, ttftMs)
	}
	if pTok != 120 || cTok != 28 || cacheTok != 40 || totTok != 148 {
		t.Fatalf("unexpected token usage: p=%d c=%d cache=%d total=%d", pTok, cTok, cacheTok, totTok)
	}
	var foundLLM bool
	for _, sp := range spans {
		if sp.Kind == "LLM" {
			foundLLM = true
			if sp.Status != "ok" {
				t.Fatalf("expected LLM span status=ok, got %s", sp.Status)
			}
			if sp.PromptTokens != 120 || sp.CompletionTokens != 28 {
				t.Fatalf("expected span tokens 120/28, got %d/%d", sp.PromptTokens, sp.CompletionTokens)
			}
		}
	}
	if !foundLLM {
		t.Fatalf("expected LLM span in snapshot, got %+v", spans)
	}
}
