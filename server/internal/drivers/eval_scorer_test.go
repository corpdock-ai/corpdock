package drivers

import "testing"

func TestScoreEvalCase(t *testing.T) {
	c := EvalCase{
		ID:               "c1",
		Name:             "北京差旅标准",
		Prompt:           "北京出差住宿上限是多少？",
		MustContain:      []string{"550", "发票"},
		MustNotContain:   []string{"1200元", "财务机密"},
		ExpectedTools:    []string{"kb_search"},
		RequireCitations: true,
	}

	// 1. All checks pass -> 100
	okRes := ScoreEvalCase(c, "根据制度[1]，北京出差住宿标准上限为 550 元/晚，需提供正规增值税发票。", []string{"kb_search"}, 1, 1450, "")
	if !okRes.Passed || okRes.Score != 100 || len(okRes.Reasons) != 0 {
		t.Fatalf("expected 100 pass, got %+v", okRes)
	}

	// 2. Hallucinated forbidden hit + missing tool -> fail
	badRes := ScoreEvalCase(c, "北京住宿上限 550 元，可提供发票，另外参考财务机密预算。", []string{}, 0, 900, "")
	if badRes.Passed || badRes.Score >= 100 || len(badRes.ForbiddenHits) != 1 || len(badRes.MissingTools) != 1 {
		t.Fatalf("expected failure with forbidden hit & missing tool, got %+v", badRes)
	}

	// 3. Empty reply or error -> score 0
	errRes := ScoreEvalCase(c, "", nil, 0, 50, "timeout")
	if errRes.Passed || errRes.Score != 0 {
		t.Fatalf("expected score 0 on error, got %+v", errRes)
	}
}
