package api

import (
	"testing"
	"time"
)

func TestResolveMetricsRangeAndPercentHelpers(t *testing.T) {
	w24 := resolveMetricsRange("")
	if w24.Key != "24h" || w24.Slots != 8 || w24.Lookback != 24*time.Hour {
		t.Fatalf("unexpected 24h default window: %+v", w24)
	}
	w7 := resolveMetricsRange("7d")
	if w7.Key != "7d" || w7.Slots != 7 || w7.Lookback != 7*24*time.Hour {
		t.Fatalf("unexpected 7d window: %+v", w7)
	}
	w30 := resolveMetricsRange("30D")
	if w30.Key != "30d" || w30.Slots != 10 || w30.Lookback != 30*24*time.Hour {
		t.Fatalf("unexpected 30d window: %+v", w30)
	}

	if got := computePercent(0, 0); got != 100 {
		t.Fatalf("zero total should default to 100%%, got %.1f", got)
	}
	if got := computePercent(9, 10); got != 90 {
		t.Fatalf("expected 90.0%%, got %.1f", got)
	}
	if got := percentile([]int{500, 100, 300, 200, 400}, 50); got != 300 {
		t.Fatalf("expected P50=300, got %d", got)
	}
}
