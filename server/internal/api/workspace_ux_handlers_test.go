package api

import "testing"

func TestExtractPageNumFromImageMeta(t *testing.T) {
	cases := []struct {
		meta    string
		url     string
		heading string
		want    int
	}{
		{`{"page_num": 12}`, "http://x/img.png", "", 12},
		{`{"page": "7"}`, "http://x/img.png", "", 7},
		{`{}`, "/api/v1/kb-images?key=kb-images/batch1/report_p3_fig2.png", "", 3},
		{`{}`, "/api/v1/kb-images?key=kb-images/batch1/page-14-chart.png", "", 14},
		{`{}`, "/api/v1/kb-images?key=kb-images/batch1/chart.png", "第三章 / 第 9 页 财务汇总", 9},
		{`{}`, "/api/v1/kb-images?key=kb-images/batch1/logo.png", "封面", 0},
	}
	for _, tc := range cases {
		if got := extractPageNumFromImageMeta(tc.meta, tc.url, tc.heading); got != tc.want {
			t.Errorf("extractPageNumFromImageMeta(%q, %q, %q) = %d, want %d", tc.meta, tc.url, tc.heading, got, tc.want)
		}
	}
}

func TestFormatUpdatedImageCaption(t *testing.T) {
	existing := "【文档插图: fig_revenue.png】\n旧 OCR 文本：营收 100 万"
	got := formatUpdatedImageCaption(existing, "修正后 OCR 文本：营收 1,280 万元")
	want := "【文档插图: fig_revenue.png】\n修正后 OCR 文本：营收 1,280 万元"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}

	gotAlreadyPrefixed := formatUpdatedImageCaption(existing, "【文档插图: custom.png】\n新说明")
	if gotAlreadyPrefixed != "【文档插图: custom.png】\n新说明" {
		t.Fatalf("unexpected double prefix: %q", gotAlreadyPrefixed)
	}

	gotPlain := formatUpdatedImageCaption("普通旧说明", "普通新说明")
	if gotPlain != "普通新说明" {
		t.Fatalf("unexpected plain caption: %q", gotPlain)
	}
}

func TestFilterSafeSessionAttachmentKeys(t *testing.T) {
	keys := []string{
		"chat-attachments/sess-abc/123456_contract.pdf.parsed.md",
		"chat-attachments/sess-abc/123456_contract.pdf.parsed.md",    // duplicate
		"chat-attachments/sess-other/999999_secret.pdf.parsed.md",    // cross-session IDOR
		"chat-attachments/sess-abc/../sess-other/leak.pdf.parsed.md", // path traversal
		"chat-attachments/sess-abc/child/private.pdf.parsed.md",
		"chat-attachments/sess-abc/child\\private.pdf.parsed.md",
		"",
	}
	got := filterSafeSessionAttachmentKeys("sess-abc", keys)
	if len(got) != 1 || got[0] != "chat-attachments/sess-abc/123456_contract.pdf.parsed.md" {
		t.Fatalf("unexpected filtered attachment keys: %+v", got)
	}
}

func TestFilterSessionImageKeys(t *testing.T) {
	own := "chat-images/sess-abc/photo.png"
	keys := []string{"artifacts/private/report.png", "chat-images/sess-other/photo.png", "chat-images/sess-abc/child/photo.png", own, own}
	got := filterSessionObjectKeys("chat-images", "sess-abc", keys, 4)
	if len(got) != 1 || got[0] != own {
		t.Fatalf("unexpected filtered image keys: %v", got)
	}
}
