package drivers

import "testing"

func TestChunkMarkdownAndSafeJoin(t *testing.T) {
	md := "# Title\n\nParagraph 1 content.\n\nParagraph 2 content."
	chunks := chunkMarkdown(md, 25)
	if len(chunks) < 2 {
		t.Fatalf("expected >= 2 chunks, got %d", len(chunks))
	}

	if _, err := safeJoin("/tmp/ws", "../../etc/passwd"); err == nil {
		t.Fatal("expected path traversal rejection, got nil error")
	}
	p, err := safeJoin("/tmp/ws", "/workspace/outputs/report.xlsx")
	if err != nil || p != "/tmp/ws/outputs/report.xlsx" {
		t.Fatalf("unexpected safeJoin result: %q, err=%v", p, err)
	}
}
