package drivers

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

type stubEmbedder struct {
	failIdx map[string]bool
	calls   int
}

func (s *stubEmbedder) Name() string    { return "stub-bge-m3" }
func (s *stubEmbedder) Dimensions() int { return 1024 }
func (s *stubEmbedder) Embed(_ context.Context, texts []string) ([][]float32, error) {
	s.calls++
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
