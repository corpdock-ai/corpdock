package api

import (
	"testing"
	"time"
)

func TestComputeRetentionSpanDays(t *testing.T) {
	now := time.Date(2026, 12, 13, 22, 30, 0, 0, time.UTC)
	if got := computeRetentionSpanDays(nil, now); got != 0 {
		t.Fatalf("nil oldest should yield 0 days, got %d", got)
	}
	sameDay := now.Add(-2 * time.Hour)
	if got := computeRetentionSpanDays(&sameDay, now); got != 1 {
		t.Fatalf("same-day log should yield 1 day span, got %d", got)
	}
	tenDaysAgo := now.Add(-10 * 24 * time.Hour)
	if got := computeRetentionSpanDays(&tenDaysAgo, now); got != 11 {
		t.Fatalf("10 days ago should yield 11 day inclusive span, got %d", got)
	}
}
