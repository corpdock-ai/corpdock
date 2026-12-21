package drivers

import (
	"context"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestSessionObjectReadsDoNotCrossSession(t *testing.T) {
	ctx := context.Background()
	store := NewLocalObjectStore(t.TempDir())
	for key, value := range map[string]string{
		"chat-attachments/parent/own.txt.parsed.md":           "own report",
		"chat-attachments/parent/child/private.txt.parsed.md": "private child report",
		"artifacts/other/private.png":                         "private image",
	} {
		if _, err := store.Put(ctx, key, strings.NewReader(value), int64(len(value)), "text/plain"); err != nil {
			t.Fatal(err)
		}
	}
	eng := &EinoAgentEngine{objectStore: store}
	req := core.RunRequest{SessionID: "parent", Prompt: "read", ImageKeys: []string{"artifacts/other/private.png"}}
	emit := func(core.EventType, string, map[string]any) {}
	msg := eng.buildUserMessageWithImages(ctx, req, loadedModel{SupportsVision: true}, emit)
	if len(msg.UserInputMultiContent) != 0 {
		t.Errorf("private image was included in another session's model input")
	}
	attachment := "chat-attachments/parent/child/private.txt.parsed.md"
	if inline := eng.loadParsedAttachmentsContext(ctx, req.SessionID, []string{attachment}, emit); inline != "" {
		t.Errorf("private attachment was included in another session's prompt: %s", inline)
	}
	out, meta, handled := eng.executeRightPathToolV2(ctx, req, loadedAgent{}, nil, "read_chat_attachment", map[string]any{"filename": "private.txt"})
	if !handled || meta["ok"] == true || strings.Contains(out, "private child report") {
		t.Errorf("private attachment was found by read tool: %s", out)
	}
	out, meta, handled = eng.executeRightPathToolV2(ctx, req, loadedAgent{}, nil, "read_chat_attachment", map[string]any{"filename": "own.txt"})
	if !handled || meta["ok"] != true || !strings.Contains(out, "own report") {
		t.Errorf("own attachment cannot be read: %s", out)
	}
}

func TestSessionObjectPrefixPreservesIdentity(t *testing.T) {
	prefixes := map[string]string{}
	for _, id := range []string{"parent", "parent/child", "parent\\child", "parent//child", "parent.", "Parent", " parent", "h.123", "测试会话"} {
		prefix := SessionObjectPrefix("chat-images", id)
		if other, exists := prefixes[prefix]; exists {
			t.Fatalf("sessions %q and %q share object prefix", other, id)
		}
		prefixes[prefix] = id
		if !IsSessionObjectKey("chat-images", id, prefix+"a..b.png") {
			t.Errorf("own image key rejected for %q", id)
		}
		for _, suffix := range []string{"../other.png", "child/private.png", "child\\private.png", "/image.png", "", ".", ".."} {
			if IsSessionObjectKey("chat-images", id, prefix+suffix) {
				t.Errorf("ambiguous image key accepted for %q: %q", id, suffix)
			}
		}
	}
	if SessionObjectPrefix("chat-images", "parent") != "chat-images/parent/" {
		t.Fatal("conventional image prefix changed")
	}
}
