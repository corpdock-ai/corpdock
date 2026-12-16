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

func TestDecomposeCompoundQuery_BilingualMultiHop(t *testing.T) {
	// 1. Multi-sentence Chinese with pronoun carry-over
	s1 := decomposeCompoundQuery("《李茂扮太子》是什么类型的电影？它的导演是谁？")
	if len(s1) != 2 || !strings.Contains(s1[1], "李茂扮太子") || !strings.Contains(s1[1], "导演") {
		t.Fatalf("expected 2 sub-queries with entity carry-over, got %v", s1)
	}

	// 2. Chinese coordinated pair (A和B)
	s2 := decomposeCompoundQuery("上海和北京2021年的GDP分别是多少？")
	if len(s2) != 2 || !strings.Contains(s2[0], "上海") || !strings.Contains(s2[1], "北京") || strings.Contains(s2[0], "分别") {
		t.Fatalf("expected Shanghai/Beijing split without 分别, got %v", s2)
	}

	// 3. English coordinated pair
	s3 := decomposeCompoundQuery("Who won the men's and women's singles Australian Open 2022?")
	if len(s3) != 2 || !strings.Contains(s3[0], "men's") || !strings.Contains(s3[1], "women's") {
		t.Fatalf("expected men's / women's split, got %v", s3)
	}

	// 4. English clause split ("and who")
	s4 := decomposeCompoundQuery("Who won the Super Bowl 2022 and who was named the MVP?")
	if len(s4) != 2 || !strings.Contains(s4[1], "Super") || !strings.Contains(s4[1], "MVP") {
		t.Fatalf("expected Super Bowl + MVP sub-query, got %v", s4)
	}

	// 5. Simple single-hop query should NOT be decomposed
	s5 := decomposeCompoundQuery("北京出差住宿标准是多少？")
	if len(s5) != 0 {
		t.Fatalf("expected no decomposition for simple query, got %v", s5)
	}

	// 6. Comma-preceded follow-up ("Based on file.md, and in 2007?") should NOT split into bogus coordination
	s6 := decomposeCompoundQuery("Based on convfinqa_004.md, and in 2007?")
	if len(s6) != 0 {
		t.Fatalf("expected no bogus coordination split for comma-and follow-up, got %v", s6)
	}
}

func TestExtractKeywords_LongQuerySpecificityAndFilenameTokens(t *testing.T) {
	longQ := "Find scientific evidence regarding the claim: The benefits of colchicine were achieved with effective widespread use of secondary prevention strategies such as high-dose statins and MDA5."
	terms := extractKeywords(longQ)
	joined := strings.ToLower(strings.Join(terms, " "))
	for _, must := range []string{"colchicine", "high-dose", "statins", "mda5"} {
		if !strings.Contains(joined, must) {
			t.Fatalf("expected late high-specificity term %q to survive extraction, got %v", must, terms)
		}
	}
	orQ := buildSafeOrTSQuery(terms)
	if !strings.Contains(orQ, "mda5") || !strings.Contains(orQ, "statins") {
		t.Fatalf("expected mda5 and statins in OR tsquery, got %q", orQ)
	}

	if !isSpecificFilenameToken("convfinqa_004") || !isSpecificFilenameToken("SOP-2026") || !isSpecificFilenameToken("员工手册") {
		t.Fatalf("expected specific filename tokens to be accepted")
	}
	for _, generic := range []string{"md", "pdf", "docx", "file", "based", "202"} {
		if isSpecificFilenameToken(generic) {
			t.Fatalf("expected generic token %q to be rejected as filename token", generic)
		}
	}
}
