package drivers

import (
	"context"
	"strings"
	"testing"
)

func TestApplyExactSandboxEdit(t *testing.T) {
	orig := "line1\nprice = 100\nline3\nprice = 100\n"

	// 1. Ambiguous match without replaceAll must fail without mutation
	_, _, _, err := ApplyExactSandboxEdit(orig, "price = 100", "price = 200", false)
	if err == nil || !strings.Contains(err.Error(), "歧义") {
		t.Fatalf("expected ambiguity error, got %v", err)
	}

	// 2. replaceAll=true replaces both occurrences cleanly
	updated, cnt, diff, err := ApplyExactSandboxEdit(orig, "price = 100", "price = 200", true)
	if err != nil || cnt != 2 || strings.Contains(updated, "100") || !strings.Contains(diff, "+ price = 200") {
		t.Fatalf("unexpected replaceAll result: cnt=%d err=%v updated=%q diff=%q", cnt, err, updated, diff)
	}

	// 3. Unique match with context succeeds cleanly
	u2, cnt2, _, err2 := ApplyExactSandboxEdit(orig, "line1\nprice = 100", "line1\nprice = 150", false)
	if err2 != nil || cnt2 != 1 || !strings.Contains(u2, "price = 150") || !strings.Contains(u2, "line3\nprice = 100") {
		t.Fatalf("unexpected unique edit: cnt=%d err=%v u2=%q", cnt2, err2, u2)
	}

	// 4. Not found returns actionable error
	if _, _, _, err := ApplyExactSandboxEdit(orig, "does_not_exist", "x", false); err == nil {
		t.Fatal("expected not-found error")
	}
}

func TestBrowseWebPageBlocksSSRF(t *testing.T) {
	for _, bad := range []string{
		"http://127.0.0.1:8080/api/v1/health",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/admin",
		"http://localhost:5432/",
	} {
		if _, err := BrowseWebPage(context.Background(), bad, 4000, true); err == nil {
			t.Fatalf("expected SSRF block for %s", bad)
		}
	}
}
