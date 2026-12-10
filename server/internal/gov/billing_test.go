package gov

import (
	"testing"
	"time"
)

func TestBillingAlertCooldownDedup(t *testing.T) {
	b := NewBillingEngine(nil)
	t0 := time.Unix(1735000000, 0)

	if !b.shouldFireAlert("wallet_low", t0, 6*time.Hour) {
		t.Fatalf("first alert should fire")
	}
	if b.shouldFireAlert("wallet_low", t0.Add(30*time.Minute), 6*time.Hour) {
		t.Fatalf("duplicate alert within cooldown should be suppressed")
	}
	if !b.shouldFireAlert("user_80:user-sales1", t0.Add(30*time.Minute), 6*time.Hour) {
		t.Fatalf("different alert key should fire independently")
	}
	if !b.shouldFireAlert("wallet_low", t0.Add(6*time.Hour+time.Second), 6*time.Hour) {
		t.Fatalf("alert after cooldown expires should fire again")
	}
}
