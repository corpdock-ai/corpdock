package drivers

import (
	"testing"
	"time"
)

func TestModelCircuitBreaker_SingleChannelNeverTrips(t *testing.T) {
	cb := NewModelCircuitBreaker()
	cfg := FailoverConfig{Enabled: true, FailureThreshold: 2, CooldownSeconds: 60}
	primaryOnly := []ResolvedChannel{
		{ChannelID: PrimaryChannelID, Label: "主渠道 ePhone", BaseURL: "https://api.ephone.ai/v1", ModelID: "deepseek-v4.1-flash", IsPrimary: true},
	}

	for i := 0; i < 5; i++ {
		_, tripped := cb.RecordFailure("model-deepseek", PrimaryChannelID, cfg, false, "timeout")
		if tripped {
			t.Fatalf("single-channel model must never trip circuit breaker on failure %d", i+1)
		}
	}
	ordered := cb.OrderedCandidates("model-deepseek", primaryOnly, cfg)
	if len(ordered) != 1 || ordered[0].ChannelID != PrimaryChannelID {
		t.Fatalf("expected single primary channel unchanged, got %+v", ordered)
	}
	snap := cb.SnapshotProvider("model-deepseek", primaryOnly, cfg)
	if snap.MultiChannelActive || snap.TrippedCount != 0 || snap.ActiveChannelID != PrimaryChannelID {
		t.Fatalf("unexpected single-channel snapshot: %+v", snap)
	}
}

func TestModelCircuitBreaker_MultiChannelTripCooldownAndAutoRecovery(t *testing.T) {
	now := time.Date(2026, 12, 16, 16, 0, 0, 0, time.UTC)
	cb := NewModelCircuitBreaker()
	cb.nowFn = func() time.Time { return now }

	cfg := FailoverConfig{Enabled: true, FailureThreshold: 3, CooldownSeconds: 120}
	channels := []ResolvedChannel{
		{ChannelID: PrimaryChannelID, Label: "主渠道 ePhone", BaseURL: "https://api.ephone.ai/v1", ModelID: "deepseek-v4.1-flash", IsPrimary: true},
		{ChannelID: "ch-same", Label: "备用同模型渠道", BaseURL: "https://backup.example.com/v1", ModelID: "deepseek-v4.1-flash"},
		{ChannelID: "ch-sf", Label: "硅基流动 V3 兜底", BaseURL: "https://api.siliconflow.cn/v1", ModelID: "deepseek-ai/DeepSeek-V3"},
	}

	// Failure 1 & 2: below threshold (3), primary stays first
	for i := 1; i <= 2; i++ {
		consec, tripped := cb.RecordFailure("m1", PrimaryChannelID, cfg, true, "502 bad gateway")
		if consec != i || tripped {
			t.Fatalf("failure %d: expected consec=%d tripped=false, got %d %v", i, i, consec, tripped)
		}
		ord := cb.OrderedCandidates("m1", channels, cfg)
		if ord[0].ChannelID != PrimaryChannelID {
			t.Fatalf("expected primary still first before threshold, got %s", ord[0].ChannelID)
		}
	}

	// Failure 3: hits threshold -> primary circuit OPENS for 120s -> routes straight to ch-same!
	consec, tripped := cb.RecordFailure("m1", PrimaryChannelID, cfg, true, "503 overloaded")
	if consec != 3 || !tripped {
		t.Fatalf("expected trip on 3rd failure, got consec=%d tripped=%v", consec, tripped)
	}
	ord := cb.OrderedCandidates("m1", channels, cfg)
	if len(ord) != 3 || ord[0].ChannelID != "ch-same" || ord[1].ChannelID != "ch-sf" || ord[2].ChannelID != PrimaryChannelID {
		t.Fatalf("expected order [ch-same, ch-sf, primary], got [%s, %s, %s]", ord[0].ChannelID, ord[1].ChannelID, ord[2].ChannelID)
	}
	snap := cb.SnapshotProvider("m1", channels, cfg)
	if !snap.MultiChannelActive || snap.TrippedCount != 1 || snap.ActiveChannelID != "ch-same" || snap.ChannelStates[0].State != "open" {
		t.Fatalf("unexpected tripped snapshot: %+v", snap)
	}

	// If ch-same also trips after 30s, ch-sf becomes active and primary (earlier expiry) beats ch-same as fallback
	now = now.Add(30 * time.Second)
	for i := 0; i < 3; i++ {
		cb.RecordFailure("m1", "ch-same", cfg, true, "429")
	}
	ord2 := cb.OrderedCandidates("m1", channels, cfg)
	if ord2[0].ChannelID != "ch-sf" || ord2[1].ChannelID != PrimaryChannelID || ord2[2].ChannelID != "ch-same" {
		t.Fatalf("expected order [ch-sf, primary, ch-same], got [%s, %s, %s]", ord2[0].ChannelID, ord2[1].ChannelID, ord2[2].ChannelID)
	}

	// Advance past primary's 120s cooldown (30 + 91 = 121s): primary becomes HALF-OPEN and returns to index 0!
	now = now.Add(91 * time.Second)
	snapHalf := cb.SnapshotProvider("m1", channels, cfg)
	if snapHalf.ChannelStates[0].State != "half_open" || snapHalf.ActiveChannelID != PrimaryChannelID {
		t.Fatalf("expected primary half_open and active after cooldown, got %+v", snapHalf)
	}

	// Primary probe succeeds -> circuit closes cleanly!
	cb.RecordSuccess("m1", PrimaryChannelID)
	snapRecovered := cb.SnapshotProvider("m1", channels, cfg)
	if snapRecovered.ChannelStates[0].State != "closed" || snapRecovered.ChannelStates[0].ConsecutiveFailures != 0 {
		t.Fatalf("expected primary closed after success, got %+v", snapRecovered.ChannelStates[0])
	}

	// Manual reset clears remaining ch-same cooldown
	cleared := cb.ResetProvider("m1")
	if cleared == 0 {
		t.Fatalf("expected ResetProvider to clear state entries")
	}
	snapReset := cb.SnapshotProvider("m1", channels, cfg)
	if snapReset.TrippedCount != 0 {
		t.Fatalf("expected 0 tripped after ResetProvider, got %+v", snapReset)
	}
}

func TestModelCircuitBreaker_DisabledConfigForcesPrimaryOnly(t *testing.T) {
	cb := NewModelCircuitBreaker()
	cfg := FailoverConfig{Enabled: false, FailureThreshold: 1, CooldownSeconds: 60}
	channels := []ResolvedChannel{
		{ChannelID: PrimaryChannelID, Label: "主渠道", IsPrimary: true},
		{ChannelID: "ch-2", Label: "备用渠道"},
	}
	cb.RecordFailure("m2", PrimaryChannelID, cfg, true, "err")
	ord := cb.OrderedCandidates("m2", channels, cfg)
	if len(ord) != 1 || ord[0].ChannelID != PrimaryChannelID {
		t.Fatalf("disabled failover should strictly use primary only, got %+v", ord)
	}
}
