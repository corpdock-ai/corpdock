package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestSanitizeShareSnapshotRedactsSecretsAndStripsRawToolArgs(t *testing.T) {
	now := time.Now()
	events := []rawSessionEvent{
		{
			Seq:       1,
			EventType: "user",
			Content:   "帮我查张三手机号 13812345678 和密钥 cd_sk_abcdef1234567890abcdef12 的报销单",
			CreatedAt: now,
		},
		{
			Seq:       2,
			EventType: "thinking",
			Content:   "INTERNAL CHAIN OF THOUGHT MUST NEVER LEAK",
			CreatedAt: now,
		},
		{
			Seq:       3,
			EventType: "tool_call",
			Content:   "kb_search",
			Metadata:  json.RawMessage(`{"args":"SECRET_DB_PASSWORD_123"}`),
			CreatedAt: now,
		},
		{
			Seq:       4,
			EventType: "tool_result",
			Content:   "RAW SANDBOX STDOUT MUST NEVER LEAK",
			CreatedAt: now,
		},
		{
			Seq:       5,
			EventType: "message",
			Content:   "已核实员工 13812345678 身份证 110101199001011234 的报销标准为 550 元/晚。",
			Metadata: json.RawMessage(`{
				"citations": [
					{"index": 1, "title": "2026差旅制度.md", "kb_name": "公司制度", "heading_path": "住宿标准", "match_type": "hybrid", "internal_secret": "drop-me"}
				]
			}`),
			CreatedAt: now,
		},
	}

	// 1. With includeTools=true
	snapWithTools := SanitizeShareSnapshot(events, true)
	if len(snapWithTools) != 2 {
		t.Fatalf("expected 2 sanitized items (user + assistant), got %d", len(snapWithTools))
	}
	rawJSON, _ := json.Marshal(snapWithTools)
	s := string(rawJSON)
	for _, forbidden := range []string{
		"13812345678",
		"110101199001011234",
		"cd_sk_abcdef1234567890abcdef12",
		"INTERNAL CHAIN OF THOUGHT",
		"SECRET_DB_PASSWORD_123",
		"RAW SANDBOX STDOUT",
		"drop-me",
	} {
		if strings.Contains(s, forbidden) {
			t.Fatalf("SanitizeShareSnapshot leaked forbidden substring %q in %s", forbidden, s)
		}
	}
	if len(snapWithTools[1].Tools) != 1 || snapWithTools[1].Tools[0] != "kb_search" {
		t.Fatalf("expected tools=[kb_search] when includeTools=true, got %+v", snapWithTools[1].Tools)
	}
	if len(snapWithTools[1].Citations) != 1 || snapWithTools[1].Citations[0]["title"] != "2026差旅制度.md" {
		t.Fatalf("expected clean citation preserved, got %+v", snapWithTools[1].Citations)
	}

	// 2. With includeTools=false
	snapNoTools := SanitizeShareSnapshot(events, false)
	if len(snapNoTools[1].Tools) != 0 {
		t.Fatalf("expected no tools when includeTools=false, got %+v", snapNoTools[1].Tools)
	}
}

func TestGenerateShareTokenFormatAndUniqueness(t *testing.T) {
	t1, err := GenerateShareToken()
	if err != nil {
		t.Fatalf("GenerateShareToken error: %v", err)
	}
	t2, err := GenerateShareToken()
	if err != nil {
		t.Fatalf("GenerateShareToken error: %v", err)
	}
	if !strings.HasPrefix(t1, "sh_") || len(t1) < 30 {
		t.Fatalf("unexpected token format: %q", t1)
	}
	if t1 == t2 {
		t.Fatalf("expected unique share tokens, got identical %q", t1)
	}
}
