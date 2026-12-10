package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestGenerateShareTokenAndSanitizeSnapshot(t *testing.T) {
	t1, err := GenerateShareToken()
	t2, err2 := GenerateShareToken()
	if err != nil || err2 != nil || !strings.HasPrefix(t1, "sh_") || len(t1) != 39 || t1 == t2 {
		t.Fatalf("unexpected share tokens: %q vs %q (%v, %v)", t1, t2, err, err2)
	}

	now := time.Now()
	events := []rawSessionEvent{
		{Seq: 1, EventType: "user", Content: "分析北京出差标准", CreatedAt: now},
		{Seq: 2, EventType: "thinking", Content: "INTERNAL CHAIN OF THOUGHT SECRET", CreatedAt: now},
		{Seq: 3, EventType: "tool_call", Content: "kb_search", Metadata: json.RawMessage(`{"args":"secret_password_123"}`), CreatedAt: now},
		{Seq: 4, EventType: "tool_result", Content: "RAW_INTERNAL_SQL_ROW_SECRET", CreatedAt: now},
		{Seq: 5, EventType: "message", Content: "北京住宿上限 **550 元/晚** [1]。", Metadata: json.RawMessage(`{"citations":[{"index":1,"title":"差旅制度","kb_name":"全员制度","heading_path":"三、住宿","match_type":"hybrid","secret_internal":"drop_me"}]}`), CreatedAt: now},
	}

	// Without tools
	clean := SanitizeShareSnapshot(events, false)
	if len(clean) != 2 {
		t.Fatalf("expected 2 sanitized items, got %d", len(clean))
	}
	rawJSON, _ := json.Marshal(clean)
	s := string(rawJSON)
	if strings.Contains(s, "INTERNAL CHAIN") || strings.Contains(s, "secret_password_123") || strings.Contains(s, "RAW_INTERNAL_SQL") || strings.Contains(s, "drop_me") {
		t.Fatalf("sensitive internal fields leaked into share snapshot: %s", s)
	}
	if len(clean[1].Citations) != 1 || clean[1].Citations[0]["title"] != "差旅制度" {
		t.Fatalf("expected sanitized citation preserved, got %+v", clean[1].Citations)
	}
	if len(clean[1].Tools) != 0 {
		t.Fatalf("expected no tools when includeTools=false")
	}

	// With tools summary (names only, never args/outputs!)
	withTools := SanitizeShareSnapshot(events, true)
	if len(withTools[1].Tools) != 1 || withTools[1].Tools[0] != "kb_search" {
		t.Fatalf("expected tool name summary only, got %+v", withTools[1].Tools)
	}
}
