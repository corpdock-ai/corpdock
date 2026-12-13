package api

import (
	"strings"
	"testing"
	"time"
)

func TestFormatSessionExportMarkdownFrontmatterAndDLP(t *testing.T) {
	ts := time.Date(2026, 12, 13, 21, 30, 0, 0, time.UTC)
	events := []sessionExportEvent{
		{Seq: 1, Type: "user", Content: "请帮我联系张经理 13812345678 核对报价", CreatedAt: ts},
		{Seq: 2, Type: "tool_call", Content: "kb_search", CreatedAt: ts},
		{Seq: 3, Type: "message", Content: "已核对，密钥 cd_sk_1234567890abcdef123456 请勿外泄", CreatedAt: ts},
	}

	mdRedacted := formatSessionExportMarkdown("sess-demo-1", "差旅核对", "web", "user-admin", events, true, ts)
	if !strings.HasPrefix(mdRedacted, "---\nsession_id: \"sess-demo-1\"\n") {
		t.Fatalf("expected YAML frontmatter header, got:\n%s", mdRedacted)
	}
	if !strings.Contains(mdRedacted, "message_count: 2") || !strings.Contains(mdRedacted, "dlp_redacted: true") {
		t.Fatalf("expected message_count=2 and dlp_redacted=true in frontmatter, got:\n%s", mdRedacted)
	}
	if strings.Contains(mdRedacted, "13812345678") || strings.Contains(mdRedacted, "cd_sk_1234567890abcdef123456") {
		t.Fatalf("sensitive phone or API key leaked into redacted markdown export:\n%s", mdRedacted)
	}

	mdRaw := formatSessionExportMarkdown("sess-demo-1", "差旅核对", "web", "user-admin", events, false, ts)
	if !strings.Contains(mdRaw, "dlp_redacted: false") {
		t.Fatalf("expected dlp_redacted=false when disabled")
	}
	if !strings.Contains(mdRaw, "13812345678") {
		t.Fatalf("expected unredacted content when redactDLP is false")
	}
}
