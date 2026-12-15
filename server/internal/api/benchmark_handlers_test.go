package api

import (
	"encoding/json"
	"testing"
)

func TestComputeBenchmarkDelta(t *testing.T) {
	base := BenchmarkRunRecord{
		PassRate:     80.0,
		RecallAt5:    85.5,
		MRR:          78.2,
		AnswerScore:  82.0,
		CitationRate: 90.0,
		AvgLatencyMs: 1200,
		P95LatencyMs: 2500,
		IngestMs:     4000,
	}
	target := BenchmarkRunRecord{
		PassRate:     84.0,
		RecallAt5:    91.0,
		MRR:          83.7,
		AnswerScore:  85.5,
		CitationRate: 92.5,
		AvgLatencyMs: 950,
		P95LatencyMs: 1900,
		IngestMs:     2200,
	}
	delta := computeBenchmarkDelta(base, target)
	if delta["pass_rate_delta"] != 4.0 {
		t.Fatalf("expected pass_rate_delta=4.0, got %v", delta["pass_rate_delta"])
	}
	if delta["recall_at_5_delta"] != 5.5 {
		t.Fatalf("expected recall_at_5_delta=5.5, got %v", delta["recall_at_5_delta"])
	}
	if delta["avg_latency_ms_delta"] != int64(-250) {
		t.Fatalf("expected avg_latency_ms_delta=-250, got %v", delta["avg_latency_ms_delta"])
	}
}

func TestNormalizeJSONRaw(t *testing.T) {
	if got := normalizeJSONRaw(nil, "{}"); got != "{}" {
		t.Fatalf("expected {}, got %s", got)
	}
	if got := normalizeJSONRaw(json.RawMessage(" null "), "[]"); got != "[]" {
		t.Fatalf("expected [], got %s", got)
	}
	if got := normalizeJSONRaw(json.RawMessage(`{"a":1}`), "{}"); got != `{"a":1}` {
		t.Fatalf("expected original json, got %s", got)
	}
}
