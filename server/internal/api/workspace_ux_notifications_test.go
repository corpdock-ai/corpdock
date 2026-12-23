package api

import (
	"testing"
	"time"
)

func TestSortNotificationItemsSeverityAndRecency(t *testing.T) {
	now := time.Date(2026, 12, 13, 22, 35, 0, 0, time.UTC)
	items := []NotificationItem{
		{ID: "doc-new", Kind: "document", Level: "info", CreatedAt: now},
		{ID: "warn-old", Kind: "system", Level: "warning", CreatedAt: now.Add(-1 * time.Hour)},
		{ID: "err-mid", Kind: "automation", Level: "error", CreatedAt: now.Add(-30 * time.Minute)},
		{ID: "appr-old", Kind: "approval", Level: "warning", CreatedAt: now.Add(-2 * time.Hour)},
		{ID: "warn-new", Kind: "system", Level: "warning", CreatedAt: now.Add(-5 * time.Minute)},
	}

	sortNotificationItems(items)
	got := []string{items[0].ID, items[1].ID, items[2].ID, items[3].ID, items[4].ID}
	want := []string{"appr-old", "err-mid", "warn-new", "warn-old", "doc-new"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("unexpected notification order: got %v, want %v", got, want)
		}
	}
}

func TestDocumentNotificationProcessingState(t *testing.T) {
	doc := DocumentNotice{ID: "doc1", Library: "demo", Filename: "manual.txt", Chunks: 2}
	ts := time.Now()
	for _, tc := range []struct {
		status  string
		missing bool
		level   string
	}{
		{"indexed", false, "success"},
		{"indexed", true, "warning"},
		{"error", true, "error"},
		{"failed", false, "error"},
	} {
		n := documentNotification("kb1", tc.status, doc, tc.missing, ts)
		if n.Level != tc.level || n.TargetID != "kb1" || n.Document == nil || *n.Document != doc {
			t.Errorf("unexpected document notification: %+v", n)
		}
	}
}
