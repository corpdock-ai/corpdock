package drivers

import (
	"context"
	"testing"
)

func TestComputeCompactionKeepTailBounds(t *testing.T) {
	if got := ComputeCompactionKeepTail(4, 6); got != 2 {
		t.Fatalf("short history (4 turns) should keep 2 verbatim, got %d", got)
	}
	if got := ComputeCompactionKeepTail(10, 4); got != 4 {
		t.Fatalf("10 turns with keep=4 should keep 4 verbatim, got %d", got)
	}
	if got := ComputeCompactionKeepTail(10, 20); got != 8 {
		t.Fatalf("configured keep > total-2 must clamp to total-2 (8), got %d", got)
	}
	if got := ComputeCompactionKeepTail(10, 0); got != 2 {
		t.Fatalf("configured keep <= 0 must clamp to floor 2, got %d", got)
	}
}

func TestSessionContextEngineValidationGuards(t *testing.T) {
	eng := &EinoAgentEngine{}
	ctx := context.Background()

	if _, err := eng.GetSessionContextStats(ctx, "", "", "", ""); err == nil {
		t.Fatalf("expected error on nil store / empty session_id in GetSessionContextStats")
	}
	if _, err := eng.CompactSessionNow(ctx, "", "", "", "", ""); err == nil {
		t.Fatalf("expected error on nil store / empty session_id in CompactSessionNow")
	}
	if _, err := eng.UncompactSessionLast(ctx, ""); err == nil {
		t.Fatalf("expected error on nil store / empty session_id in UncompactSessionLast")
	}
	if _, err := eng.ResolveApprovalWithOptions(ctx, "", ApprovalDecisionOptions{}); err == nil {
		t.Fatalf("expected error on nil store / empty approval_id in ResolveApprovalWithOptions")
	}
	if _, err := eng.ResolveApprovalWithOptions(ctx, "apr-1", ApprovalDecisionOptions{Approved: true, EditedArgs: "{bad-json"}); err == nil {
		t.Fatalf("expected malformed EditedArgs JSON to be rejected before DB claim")
	}
}
