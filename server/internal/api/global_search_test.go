package api

import (
	"strings"
	"testing"
)

func TestExtractSearchSnippet(t *testing.T) {
	doc := "第一章 总则。为规范公司员工出差管理，特制定本制度。一线城市北京、上海、广州、深圳住宿标准上限为 550 元/晚，高铁限二等座，餐补 100 元/天。"
	snip := extractSearchSnippet(doc, "550 元/晚", 30)
	if !strings.Contains(snip, "550 元/晚") {
		t.Fatalf("expected snippet to contain matched query, got %q", snip)
	}
	if len([]rune(snip)) > 34 {
		t.Fatalf("expected bounded snippet length, got %d runes: %q", len([]rune(snip)), snip)
	}
	short := extractSearchSnippet("简短文本", "简短", 56)
	if short != "简短文本" {
		t.Fatalf("expected unchanged short text, got %q", short)
	}
}
