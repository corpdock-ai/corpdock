package drivers

import (
	"strings"
	"testing"
)

func TestExtractKeywords_BilingualAndStopwords(t *testing.T) {
	enTerms := extractKeywords("Where is the Super Bowl held in 2022?")
	joined := strings.ToLower(strings.Join(enTerms, " "))
	if !strings.Contains(joined, "super") || !strings.Contains(joined, "bowl") || !strings.Contains(joined, "2022") {
		t.Fatalf("expected Super/Bowl/2022 in extracted keywords, got %v", enTerms)
	}
	for _, stop := range []string{"where", "is", "the", "in"} {
		for _, got := range enTerms {
			if strings.EqualFold(got, stop) {
				t.Fatalf("stopword %q should not be in extracted keywords: %v", stop, enTerms)
			}
		}
	}
	orQ := buildSafeOrTSQuery(enTerms)
	if !strings.Contains(orQ, "super") || !strings.Contains(orQ, "|") || !strings.Contains(orQ, "2022") {
		t.Fatalf("unexpected OR tsquery: %q", orQ)
	}

	zhTerms := extractKeywords("《战国无双3》是由哪两个公司合作开发的？")
	zhJoined := strings.Join(zhTerms, " ")
	if !strings.Contains(zhJoined, "战国无双3") {
		t.Fatalf("expected quoted entity 战国无双3 in extracted keywords, got %v", zhTerms)
	}
}
