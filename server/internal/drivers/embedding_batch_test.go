package drivers

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

type stubEmbedder struct {
	failIdx map[string]bool
	calls   atomic.Int64
}

func (s *stubEmbedder) Name() string    { return "stub-bge-m3" }
func (s *stubEmbedder) Dimensions() int { return 1024 }
func (s *stubEmbedder) Embed(_ context.Context, texts []string) ([][]float32, error) {
	s.calls.Add(1)
	for _, t := range texts {
		if s.failIdx[t] {
			return nil, fmt.Errorf("simulated upstream 400 on %s", t)
		}
	}
	out := make([][]float32, len(texts))
	for i := range texts {
		v := make([]float32, 1024)
		v[0] = 0.5
		out[i] = v
	}
	return out, nil
}

func TestSanitizeEmbeddingTexts(t *testing.T) {
	long := strings.Repeat("公式测试", 2000) // 8000 runes
	got := sanitizeEmbeddingTexts([]string{"", "   ", "hello", long}, 6000)
	if len(got) != 4 {
		t.Fatalf("expected 4 outputs, got %d", len(got))
	}
	if got[0] != " " || got[1] != " " {
		t.Fatalf("empty strings should normalize to single space, got %q / %q", got[0], got[1])
	}
	if got[2] != "hello" {
		t.Fatalf("expected hello, got %q", got[2])
	}
	if len([]rune(got[3])) != 6000 {
		t.Fatalf("expected truncated to 6000 runes, got %d", len([]rune(got[3])))
	}
}

func TestEmbedBatchedSafeBisectsOnSingleBadChunk(t *testing.T) {
	texts := []string{"c0", "c1", "BAD_CHUNK", "c3", "c4", "c5"}
	emb := &stubEmbedder{failIdx: map[string]bool{"BAD_CHUNK": true}}
	vecs, err := embedBatchedSafe(context.Background(), emb, texts, 6)
	if err == nil {
		t.Fatalf("expected lastErr to be reported when one chunk fails")
	}
	if len(vecs) != 5 {
		t.Fatalf("expected 5 healthy chunks embedded despite 1 bad chunk, got %d", len(vecs))
	}
	if _, exists := vecs[2]; exists {
		t.Fatalf("BAD_CHUNK should not have a vector")
	}
	for _, okIdx := range []int{0, 1, 3, 4, 5} {
		if len(vecs[okIdx]) != 1024 {
			t.Fatalf("chunk %d missing 1024d vector", okIdx)
		}
	}
}

func TestEmbedBatchedSafeConcurrentMultiBatch(t *testing.T) {
	texts := make([]string, 100)
	for i := range texts {
		texts[i] = fmt.Sprintf("chunk-%d", i)
	}
	texts[47] = "BAD_CHUNK"
	emb := &stubEmbedder{failIdx: map[string]bool{"BAD_CHUNK": true}}
	vecs, err := embedBatchedSafe(context.Background(), emb, texts, 16)
	if err == nil {
		t.Fatalf("expected error from injected bad chunk")
	}
	if len(vecs) != 99 {
		t.Fatalf("expected 99 embedded vectors across concurrent batches, got %d", len(vecs))
	}
	if _, ok := vecs[47]; ok {
		t.Fatalf("bad chunk 47 should not have vector")
	}
}

func TestComputeLocalRerankScoresPrefersRareDomainEntityAndWordBoundary(t *testing.T) {
	if matchesQueryToken("the strategy state detects error", "tet") {
		t.Fatalf("short ASCII token 'tet' must not falsely match inside 'state' or 'strategy'")
	}
	if !matchesQueryToken(strings.ToLower("loss of TET protein function"), "tet") {
		t.Fatalf("short ASCII token 'tet' must match whole word 'TET'")
	}
	if !matchesQueryToken(strings.ToLower("Tet1 and Tet2 regulate 5-hmC"), "tet") {
		t.Fatalf("short ASCII acronym 'tet' must match numbered family 'Tet1'/'Tet2'")
	}
	if !matchesQueryToken("gpt4o benchmark", "gpt") {
		t.Fatalf("short ASCII acronym 'gpt' must match 'gpt4o'")
	}

	kws := extractKeywords("Find scientific evidence regarding convfinqa_061.md high-dose N-terminal cross-encoder")
	kwSet := make(map[string]bool, len(kws))
	for _, k := range kws {
		kwSet[strings.ToLower(k)] = true
	}
	if kwSet["find"] || kwSet["regarding"] {
		t.Fatalf("conversational boilerplate stopwords should be filtered out, got %v", kws)
	}
	if kwSet["convfinqa"] {
		t.Fatalf("underscored filename 'convfinqa_061' must NOT be split into generic prefix 'convfinqa', got %v", kws)
	}
	for _, want := range []string{"convfinqa_061", "high-dose", "high", "dose", "n-terminal", "terminal", "cross-encoder", "cross", "encoder"} {
		if !kwSet[want] {
			t.Fatalf("expected keyword extraction to include %q, got %v", want, kws)
		}
	}

	query := "Find scientific evidence regarding the claim: The loss of TET protein functions affects hematopoiesis"
	cands := []core.RerankCandidate{
		{ID: "noise-1", Text: "This scientific evidence study regarding the claim shows state strategy effects on cells.", RetrievalScore: 0.70},
		{ID: "noise-2", Text: "Another scientific evidence paper regarding the claim discusses state protein models.", RetrievalScore: 0.70},
		{ID: "noise-3", Text: "General scientific evidence regarding protein claim in biology.", RetrievalScore: 0.70},
		{ID: "gold", Text: "TET protein loss of function disrupts hematopoiesis and myeloid differentiation.", RetrievalScore: 0.70},
	}
	scores := computeLocalRerankScores(query, cands)
	if scores[3] <= scores[0] || scores[3] <= scores[1] {
		t.Fatalf("expected rare-entity gold doc (TET + hematopoiesis) to outscore boilerplate docs: %+v", scores)
	}
}

func TestApplyExplicitFilenameAffinityBoostsNamedDocument(t *testing.T) {
	hits := []RankedHit{
		{ChunkID: "c1", Title: "convfinqa_152.md", Score: 0.77},
		{ChunkID: "c2", Title: "convfinqa_061.md", Score: 0.68},
	}
	applyExplicitFilenameAffinity("Based on convfinqa_061.md, what portion of long-term debt is current?", hits)
	if hits[0].Title != "convfinqa_061.md" {
		t.Fatalf("expected explicitly named convfinqa_061.md to rank #1, got %+v", hits)
	}
}
