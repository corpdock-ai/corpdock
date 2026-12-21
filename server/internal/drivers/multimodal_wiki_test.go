package drivers

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
)

type memObjectStore struct {
	data map[string][]byte
}

func (m *memObjectStore) Name() string     { return "mem-store" }
func (m *memObjectStore) Provider() string { return "mem" }
func (m *memObjectStore) Put(_ context.Context, key string, r io.Reader, _ int64, ct string) (core.ObjectMeta, error) {
	b, _ := io.ReadAll(r)
	m.data[key] = b
	return core.ObjectMeta{Key: key, Size: int64(len(b)), ContentType: ct, Provider: "mem"}, nil
}
func (m *memObjectStore) Get(_ context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	b, ok := m.data[key]
	if !ok {
		return nil, core.ObjectMeta{}, io.EOF
	}
	return io.NopCloser(bytes.NewReader(b)), core.ObjectMeta{Key: key, Size: int64(len(b)), ContentType: "image/png", Provider: "mem"}, nil
}
func (m *memObjectStore) Delete(_ context.Context, key string) error { delete(m.data, key); return nil }
func (m *memObjectStore) Stat(_ context.Context, key string) (core.ObjectMeta, error) {
	b, ok := m.data[key]
	if !ok {
		return core.ObjectMeta{}, io.EOF
	}
	return core.ObjectMeta{Key: key, Size: int64(len(b)), ContentType: "image/png", Provider: "mem"}, nil
}
func (m *memObjectStore) List(_ context.Context, _ string, _ int) ([]core.ObjectMeta, error) {
	return nil, nil
}
func (m *memObjectStore) HealthCheck(_ context.Context) error { return nil }

func TestBuildUserMessageWithImages_NativeVision(t *testing.T) {
	// 1x1 PNG header bytes
	pngBytes := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d}
	os := &memObjectStore{data: map[string][]byte{"chat-images/s1/chart.png": pngBytes}}
	eng := &EinoAgentEngine{objectStore: os}

	req := core.RunRequest{
		SessionID: "s1",
		Prompt:    "请分析这张图表",
		ImageKeys: []string{"chat-images/s1/chart.png"},
	}
	lm := loadedModel{ModelID: "deepseek-v4.1-flash", SupportsVision: true}

	var thinkingEvents []string
	msg := eng.buildUserMessageWithImages(context.Background(), req, lm, func(et core.EventType, content string, _ map[string]any) {
		if et == core.EventThinking {
			thinkingEvents = append(thinkingEvents, content)
		}
	})

	if msg.Role != schema.User {
		t.Fatalf("expected user role, got %s", msg.Role)
	}
	if len(msg.UserInputMultiContent) != 2 {
		t.Fatalf("expected 2 multimodal parts (text + image), got %d", len(msg.UserInputMultiContent))
	}
	if msg.UserInputMultiContent[0].Type != schema.ChatMessagePartTypeText || msg.UserInputMultiContent[0].Text != "请分析这张图表" {
		t.Fatalf("unexpected text part: %+v", msg.UserInputMultiContent[0])
	}
	imgPart := msg.UserInputMultiContent[1]
	if imgPart.Type != schema.ChatMessagePartTypeImageURL || imgPart.Image == nil || imgPart.Image.URL == nil {
		t.Fatalf("expected image URL part, got %+v", imgPart)
	}
	if !strings.HasPrefix(*imgPart.Image.URL, "data:image/png;base64,") {
		t.Fatalf("expected png base64 data URI, got %s", *imgPart.Image.URL)
	}
	if len(thinkingEvents) == 0 {
		t.Fatalf("expected thinking event confirming multimodal injection")
	}
}

func TestBuildUserMessageWithImages_NoImagesReturnsPlainText(t *testing.T) {
	eng := &EinoAgentEngine{}
	msg := eng.buildUserMessageWithImages(context.Background(), core.RunRequest{Prompt: "你好"}, loadedModel{SupportsVision: true}, func(core.EventType, string, map[string]any) {})
	if msg.Content != "你好" || len(msg.UserInputMultiContent) != 0 {
		t.Fatalf("expected plain text message, got content=%q parts=%d", msg.Content, len(msg.UserInputMultiContent))
	}
}

func TestWikiReplaceAndLinkExtraction(t *testing.T) {
	orig := "# 差旅制度\n\n住宿标准：一线城市 500 元/晚。\n参见 [[报销审批流程]]。"
	updated, cnt, diff, err := ApplyExactSandboxEdit(orig, "一线城市 500 元/晚", "一线城市 650 元/晚（参考 [[财务合规规范|合规细则]]）", false)
	if err != nil {
		t.Fatalf("unexpected edit err: %v", err)
	}
	if cnt != 1 || !strings.Contains(diff, "+ 一线城市 650 元/晚") {
		t.Fatalf("unexpected diff/cnt: cnt=%d diff=%s", cnt, diff)
	}
	links := ExtractWikiLinks(updated)
	if len(links) != 2 || links[0] != "财务合规规范" || links[1] != "报销审批流程" {
		t.Fatalf("expected 2 extracted wiki links, got %v", links)
	}
}
