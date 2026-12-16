package api

import "testing"

func TestBenchmarkScorerParity(t *testing.T) {
	if !benchMatchExpectedAnswer([]string{"yes"}, "Answer: Yes, both buildings are in New York.") {
		t.Fatal("expected word-boundary match for short ASCII answer 'yes'")
	}
	if benchMatchExpectedAnswer([]string{"no"}, "The document mentions innovation in Europe.") {
		t.Fatal("short ASCII 'no' must not match inside 'innovation'")
	}
	if !benchMatchExpectedAnswer([]string{"$9,068"}, "Unadjusted EBITDA less capex is 9068 million USD.") {
		t.Fatal("expected numeric tolerance match for formatted currency")
	}
	if !benchMatchExpectedAnswer([]string{"16.5%"}, "The margin equals 0.165 (16.50%).") {
		t.Fatal("expected percentage scale match")
	}
	if !benchIsLeadingRefusal("Not found in the knowledge base — however let me guess.") {
		t.Fatal("expected leading refusal to be detected")
	}
	if benchIsLeadingRefusal("That was not the case according to page 4.") {
		t.Fatal("'was not the case' must not be misclassified as leading refusal")
	}
	if benchIsLeadingRefusal("**No** — the knowledge base does not support them being in the same neighborhood; they are in two different districts.") {
		t.Fatal("valid factual 'No' answer must not be misclassified as leading refusal")
	}
	if !benchIsLeadingRefusal("The knowledge base does not support this premise: the survey did not record that figure.") {
		t.Fatal("explicit premise-rejection must still be detected as leading refusal")
	}
	if !benchIsRefusalReply("The knowledge base does not support this premise.") {
		t.Fatal("expected premise-rejection refusal reply detection")
	}
	if !benchIsRefusalReply("知识库中未找到相关信息，无法回答该问题。") {
		t.Fatal("expected Chinese refusal reply detection")
	}
	if !benchMatchGoldDoc(map[string]any{"filename": "AMD_2022_10K.pdf"}, []string{"AMD_2022_10K.pdf"}) {
		t.Fatal("expected gold doc match on filename")
	}
	gid, gname, _ := classifyBenchmarkGroup(benchmarkDatasetFile{DatasetID: "complex_pdf_financebench_10k", Category: "complex_pdf_financial"})
	if gid != "finance_10k" || gname == "" {
		t.Fatalf("unexpected group classification: %s / %s", gid, gname)
	}
	if got := benchPercentile([]int64{100, 200, 300, 400, 1000}, 95); got != 1000 {
		t.Fatalf("expected p95=1000, got %d", got)
	}
}
