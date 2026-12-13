package gov

import (
	"context"
	"math"
	"testing"
	"time"
)

func TestCalculateTokenCostAndRounding(t *testing.T) {
	// 1M uncached input ($0.14) + 500k output ($0.28 -> $0.14) = $0.28 => 280 credits @ 1000 cr/USD
	usd, cr := CalculateTokenCost(1_000_000, 500_000, 0, 0.14, 0.28, 0.028, 1000)
	if usd != 0.28 || cr != 280 {
		t.Fatalf("expected ($0.28, 280 cr), got ($%v, %v cr)", usd, cr)
	}

	// Cached prompt discount: 1M prompt of which 800k cached -> 200k*0.14 + 800k*0.028 = 0.028 + 0.0224 = 0.0504
	usd2, cr2 := CalculateTokenCost(1_000_000, 0, 800_000, 0.14, 0.28, 0.028, 1000)
	if usd2 != 0.0504 || cr2 != 50.4 {
		t.Fatalf("expected ($0.0504, 50.4 cr), got ($%v, %v cr)", usd2, cr2)
	}

	// Negative / oversized cachedTokens clamped safely
	usd3, cr3 := CalculateTokenCost(1000, -50, 5000, 1.0, 2.0, 0.1, 0)
	if usd3 != 0.001 || cr3 != 1.0 {
		t.Fatalf("expected fallback ($0.001, 1.0 cr), got ($%v, %v cr)", usd3, cr3)
	}
}

func TestBillingEngineGuardsAndAlertCooldown(t *testing.T) {
	eng := NewBillingEngine(nil)
	if q, err := eng.CheckAllowed(context.Background(), "user-admin"); err != nil || q.DepartmentID != "dept-root" {
		t.Fatalf("nil-store CheckAllowed failed: %+v err=%v", q, err)
	}
	if _, err := eng.Recharge(context.Background(), math.NaN(), "u1", ""); err == nil {
		t.Fatalf("expected NaN recharge rejected")
	}
	if _, err := eng.Recharge(context.Background(), math.Inf(1), "u1", ""); err == nil {
		t.Fatalf("expected +Inf recharge rejected")
	}
	if _, err := eng.Recharge(context.Background(), 200_000_000, "u1", ""); err == nil {
		t.Fatalf("expected excessive recharge rejected")
	}

	t0 := time.Now()
	if !eng.shouldFireAlert("wallet_low", t0, 6*time.Hour) {
		t.Fatalf("first alert should fire")
	}
	if eng.shouldFireAlert("wallet_low", t0.Add(2*time.Hour), 6*time.Hour) {
		t.Fatalf("alert within cooldown must be suppressed")
	}
	if !eng.shouldFireAlert("wallet_low", t0.Add(7*time.Hour), 6*time.Hour) {
		t.Fatalf("alert after cooldown must fire again")
	}
}

func TestShouldDowngradeForBudget(t *testing.T) {
	pol := BudgetDowngradePolicy{Enabled: true, ThresholdPct: 80, FallbackModelID: "mdl-eco"}
	if ok, pct := ShouldDowngradeForBudget(15, 20, pol); ok || pct != 75 {
		t.Fatalf("expected no downgrade at 75%%, got ok=%v pct=%d", ok, pct)
	}
	if ok, pct := ShouldDowngradeForBudget(16.2, 20, pol); !ok || pct != 81 {
		t.Fatalf("expected downgrade at 81%%, got ok=%v pct=%d", ok, pct)
	}
	if ok, _ := ShouldDowngradeForBudget(18, 20, BudgetDowngradePolicy{Enabled: false, ThresholdPct: 80, FallbackModelID: "mdl-eco"}); ok {
		t.Fatalf("expected no downgrade when policy disabled")
	}
	if ok, _ := ShouldDowngradeForBudget(18, 0, pol); ok {
		t.Fatalf("expected no downgrade when monthly budget is unlimited (0)")
	}
}
