package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"
	"unicode"

	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// RankedHit carries full retrieval & reranking score diagnostics (WeKnora-grade transparency).
type RankedHit struct {
	ChunkID         string  `json:"chunk_id"`
	DocumentID      string  `json:"document_id"`
	KBID            string  `json:"kb_id"`
	KBName          string  `json:"kb_name"`
	Title           string  `json:"title"`
	HeadingPath     string  `json:"heading_path"`
	Content         string  `json:"content"`
	DocType         string  `json:"doc_type"` // document | faq
	VectorScore     float64 `json:"vector_score"`
	KeywordScore    float64 `json:"keyword_score"`
	RRFScore        float64 `json:"rrf_score"`
	RerankScore     float64 `json:"rerank_score"`
	Score           float64 `json:"score"`
	MatchType       string  `json:"match_type"` // hybrid | vector | keyword | reranked | ragflow
	FAQBoosted      bool    `json:"faq_boosted"`
	ChunkIndex      int     `json:"chunk_index,omitempty"`
	ChunkType       string  `json:"chunk_type,omitempty"`
	ImageURL        string  `json:"image_url,omitempty"`
	ParentResolved  bool    `json:"parent_resolved,omitempty"`
	NeighborContext string  `json:"neighbor_context,omitempty"`
}

// FuseRRF merges vector and keyword candidate lists via weighted Reciprocal Rank Fusion (k=60),
// normalizes scores to [0, 1], and applies WeKnora-inspired FAQ priority boosting.
func FuseRRF(vecHits, kwHits []RankedHit, vecWeight, kwWeight, faqBoost float64) []RankedHit {
	const rrfK = 60.0
	if vecWeight <= 0 && kwWeight <= 0 {
		vecWeight, kwWeight = 0.65, 0.35
	}
	if faqBoost < 1.0 {
		faqBoost = 1.0
	}

	merged := make(map[string]*RankedHit)
	seenVec := make(map[string]bool, len(vecHits))
	vecRank := 0
	for _, h := range vecHits {
		vScore := sanitizeUnitScore(h.VectorScore)
		if seenVec[h.ChunkID] {
			if ex := merged[h.ChunkID]; ex != nil && vScore > ex.VectorScore {
				ex.VectorScore = vScore
			}
			continue
		}
		seenVec[h.ChunkID] = true
		vecRank++
		cp := h
		cp.VectorScore = vScore
		cp.KeywordScore = sanitizeUnitScore(h.KeywordScore)
		cp.RRFScore += vecWeight / (rrfK + float64(vecRank))
		cp.MatchType = "vector"
		merged[h.ChunkID] = &cp
	}
	seenKW := make(map[string]bool, len(kwHits))
	kwRank := 0
	for _, h := range kwHits {
		kScore := sanitizeUnitScore(h.KeywordScore)
		if seenKW[h.ChunkID] {
			if ex := merged[h.ChunkID]; ex != nil && kScore > ex.KeywordScore {
				ex.KeywordScore = kScore
			}
			continue
		}
		seenKW[h.ChunkID] = true
		kwRank++
		if ex, ok := merged[h.ChunkID]; ok {
			ex.KeywordScore = math.Max(ex.KeywordScore, kScore)
			ex.RRFScore += kwWeight / (rrfK + float64(kwRank))
			ex.MatchType = "hybrid"
		} else {
			cp := h
			cp.VectorScore = sanitizeUnitScore(h.VectorScore)
			cp.KeywordScore = kScore
			cp.RRFScore += kwWeight / (rrfK + float64(kwRank))
			cp.MatchType = "keyword"
			merged[h.ChunkID] = &cp
		}
	}

	out := make([]RankedHit, 0, len(merged))
	maxPossible := (vecWeight + kwWeight) / (rrfK + 1.0)
	if maxPossible <= 0 {
		maxPossible = 1.0
	}

	for _, h := range merged {
		// Combine normalized RRF rank score with raw vector/keyword confidence so [0, 1] scale is intuitive
		normRRF := math.Min(1.0, h.RRFScore/maxPossible)
		rawSignal := math.Max(h.VectorScore, h.KeywordScore)
		composite := 0.55*normRRF + 0.45*rawSignal
		if h.DocType == "faq" && faqBoost > 1.0 {
			composite = math.Min(1.0, composite*faqBoost)
			h.FAQBoosted = true
		}
		h.RRFScore = round4(normRRF)
		h.VectorScore = round4(h.VectorScore)
		h.KeywordScore = round4(h.KeywordScore)
		h.Score = round4(composite)
		out = append(out, *h)
	}

	sort.SliceStable(out, func(i, j int) bool {
		return out[i].Score > out[j].Score
	})
	return out
}

// ApplyPerDocDiversityCap enforces a soft per-document chunk cap when retrieving across
// multi-document knowledge bases (topK >= 5 and >= 3 distinct candidate documents) so a single
// long document cannot monopolize every TopK slot and starve cross-document multi-hop evidence.
// Pass 1 takes up to maxPerDoc chunks per document (while guarding relevance >= 0.35 * topScore);
// Pass 2 backfills any remaining slots in strict score order so single-doc KBs lose zero recall.
func ApplyPerDocDiversityCap(candidates []RankedHit, topK int) []RankedHit {
	if topK <= 0 || len(candidates) == 0 {
		return []RankedHit{}
	}
	if len(candidates) <= topK || topK < 5 {
		return append([]RankedHit(nil), candidates[:min(topK, len(candidates))]...)
	}
	distinctDocs := make(map[string]struct{}, 8)
	for _, c := range candidates {
		if c.DocumentID != "" {
			distinctDocs[c.DocumentID] = struct{}{}
		}
	}
	if len(distinctDocs) < 3 {
		return append([]RankedHit(nil), candidates[:topK]...)
	}
	maxPerDoc := max(2, topK/4)
	if topK <= 6 {
		maxPerDoc = 2
	}
	topScore := candidates[0].Score
	minRelevantScore := topScore * 0.35

	out := make([]RankedHit, 0, topK)
	used := make([]bool, len(candidates))
	perDoc := make(map[string]int, len(distinctDocs))

	// Pass 1: score-ordered with per-document soft cap for sufficiently relevant candidates
	for i, c := range candidates {
		if len(out) >= topK {
			break
		}
		if c.Score < minRelevantScore && len(out) > 0 {
			continue
		}
		if c.DocumentID != "" && perDoc[c.DocumentID] >= maxPerDoc {
			continue
		}
		used[i] = true
		if c.DocumentID != "" {
			perDoc[c.DocumentID]++
		}
		out = append(out, c)
	}
	// Pass 2: backfill any remaining slots in strict score order
	for i, c := range candidates {
		if len(out) >= topK {
			break
		}
		if used[i] {
			continue
		}
		out = append(out, c)
	}
	return out
}

// SelectMMR applies Maximal Marginal Relevance (borrowed from WeKnora internal/reranking/mmr.go)
// using bilingual word + CJK bigram Jaccard overlap to eliminate near-duplicate top-K chunks.
func SelectMMR(candidates []RankedHit, topK int, lambda float64) []RankedHit {
	if topK <= 0 || len(candidates) == 0 {
		return []RankedHit{}
	}
	if len(candidates) <= 1 || topK == 1 {
		limit := min(topK, len(candidates))
		return append([]RankedHit(nil), candidates[:limit]...)
	}
	if lambda <= 0 || lambda > 1 {
		lambda = 0.7
	}

	sets := make([]map[string]struct{}, len(candidates))
	for i, c := range candidates {
		sets[i] = tokenizeBilingual(c.Content)
	}

	selected := make([]RankedHit, 0, min(topK, len(candidates)))
	taken := make([]bool, len(candidates))
	maxRedundancy := make([]float64, len(candidates))

	for len(selected) < topK {
		bestIdx := -1
		bestMMR := math.Inf(-1)
		for i, c := range candidates {
			if taken[i] {
				continue
			}
			mmr := lambda*c.Score - (1.0-lambda)*maxRedundancy[i]
			if mmr > bestMMR {
				bestMMR = mmr
				bestIdx = i
			}
		}
		if bestIdx < 0 {
			break
		}
		taken[bestIdx] = true
		selected = append(selected, candidates[bestIdx])

		for i := range candidates {
			if taken[i] {
				continue
			}
			sim := jaccardSim(sets[i], sets[bestIdx])
			if sim > maxRedundancy[i] {
				maxRedundancy[i] = sim
			}
		}
	}
	return selected
}

// FilterWithDegradation filters candidates by similarity threshold, gracefully degrading (WeKnora pattern)
// if a strict threshold eliminates all hits while still refusing garbage (< 0.12).
func FilterWithDegradation(candidates []RankedHit, threshold float64) []RankedHit {
	if len(candidates) == 0 || threshold <= 0 {
		return candidates
	}
	keep := func(th float64) []RankedHit {
		var out []RankedHit
		for _, c := range candidates {
			if c.Score >= th {
				out = append(out, c)
			}
		}
		return out
	}
	if res := keep(threshold); len(res) > 0 {
		return res
	}
	// Degrade once at 0.7x (down to 0.12 floor)
	degraded := math.Max(0.12, threshold*0.7)
	if res := keep(degraded); len(res) > 0 {
		return res
	}
	if candidates[0].Score >= 0.12 {
		return candidates[:1]
	}
	return []RankedHit{}
}

// ExternalReranker calls any standard /rerank API (SiliconFlow BGE-Reranker, Jina, Cohere, Bailian, vLLM/TEI).
type ExternalReranker struct {
	BaseURL string
	APIKey  string
	Model   string
	HTTP    *http.Client
}

func (r *ExternalReranker) Rerank(ctx context.Context, query string, candidates []RankedHit, topN int) ([]RankedHit, error) {
	if r == nil || strings.TrimSpace(r.BaseURL) == "" || strings.TrimSpace(r.APIKey) == "" || len(candidates) == 0 {
		return candidates, fmt.Errorf("reranker not configured")
	}
	if err := security.ValidateServiceEndpointURL(r.BaseURL); err != nil {
		return candidates, fmt.Errorf("reranker endpoint blocked by SSRF policy: %w", err)
	}
	if topN <= 0 || topN > len(candidates) {
		topN = len(candidates)
	}
	safeQuery := truncateRerankRunes(strings.TrimSpace(query), 800)
	if safeQuery == "" {
		return candidates[:topN], nil
	}
	docs := make([]string, len(candidates))
	for i, c := range candidates {
		d := truncateRerankRunes(strings.TrimSpace(c.Content), 2000)
		if d == "" {
			d = "(empty)"
		}
		docs[i] = d
	}
	modelName := r.Model
	if modelName == "" {
		modelName = "BAAI/bge-reranker-v2-m3"
	}
	payload, _ := json.Marshal(map[string]any{
		"model":            modelName,
		"query":            safeQuery,
		"documents":        docs,
		"top_n":            topN,
		"return_documents": false,
	})
	url := strings.TrimRight(r.BaseURL, "/")
	if !strings.HasSuffix(url, "/rerank") {
		url += "/rerank"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return candidates, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+r.APIKey)

	client := r.HTTP
	if client == nil {
		client = rerankHTTPClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return candidates, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return candidates, fmt.Errorf("rerank HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}

	var parsed struct {
		Results []struct {
			Index          int     `json:"index"`
			RelevanceScore float64 `json:"relevance_score"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return candidates, err
	}
	if len(parsed.Results) == 0 {
		return candidates, fmt.Errorf("empty rerank results")
	}

	out := make([]RankedHit, 0, len(parsed.Results))
	for _, item := range parsed.Results {
		if item.Index < 0 || item.Index >= len(candidates) {
			continue
		}
		h := candidates[item.Index]
		relScore := sanitizeUnitScore(item.RelevanceScore)
		h.RerankScore = round4(relScore)
		h.Score = round4(0.75*relScore + 0.25*sanitizeUnitScore(h.Score))
		h.MatchType = "reranked"
		out = append(out, h)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].Score > out[j].Score
	})
	return out, nil
}

// tokenizeBilingual builds a token set of lowercase Latin words + CJK character bigrams for accurate Jaccard MMR.
func tokenizeBilingual(s string) map[string]struct{} {
	set := make(map[string]struct{})
	var word []rune
	var prevCJK rune
	for _, r := range strings.ToLower(s) {
		if unicode.Is(unicode.Han, r) {
			if len(word) > 0 {
				set[string(word)] = struct{}{}
				word = word[:0]
			}
			set[string(r)] = struct{}{}
			if prevCJK != 0 {
				set[string([]rune{prevCJK, r})] = struct{}{}
			}
			prevCJK = r
		} else if unicode.IsLetter(r) || unicode.IsDigit(r) {
			prevCJK = 0
			word = append(word, r)
		} else {
			prevCJK = 0
			if len(word) > 0 {
				set[string(word)] = struct{}{}
				word = word[:0]
			}
		}
	}
	if len(word) > 0 {
		set[string(word)] = struct{}{}
	}
	return set
}

func jaccardSim(a, b map[string]struct{}) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	if len(a) > len(b) {
		a, b = b, a
	}
	inter := 0
	for k := range a {
		if _, ok := b[k]; ok {
			inter++
		}
	}
	union := len(a) + len(b) - inter
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

func sanitizeUnitScore(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func round4(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*10000) / 10000
}

func truncateRerankRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || len(s) <= maxRunes {
		return s
	}
	rs := []rune(s)
	if len(rs) <= maxRunes {
		return s
	}
	return string(rs[:maxRunes])
}
