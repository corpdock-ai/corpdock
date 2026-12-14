package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestCompositeRerankerLocalAndRemoteAPI(t *testing.T) {
	candidates := []core.RerankCandidate{
		{ID: "c1", Text: "公司 WiFi 密码与内网 VPN 申请流程，请联系 IT 服务台。", RetrievalScore: 0.72},
		{ID: "c2", Text: "2026 差旅报销标准：北京上海一线城市住宿上限 550 元/晚，餐补 100 元/天。", RetrievalScore: 0.65},
		{ID: "c3", Text: "办公设备采购预算审批流程。", RetrievalScore: 0.60},
	}

	// 1. Zero-latency local composite reranker should lift exact-match Beijing travel policy chunk to #1
	reranker := NewCompositeReranker(nil, nil)
	scores, driver, err := reranker.RerankWithMode(context.Background(), "北京出差住宿上限和餐补标准", candidates, "local", "", "")
	if err != nil {
		t.Fatalf("local rerank failed: %v", err)
	}
	if driver != "local-composite" {
		t.Fatalf("expected driver local-composite, got %s", driver)
	}
	if len(scores) != 3 || scores[0].Index != 1 {
		t.Fatalf("expected candidate #1 (travel policy) ranked first, got %+v", scores)
	}

	// 2. Remote Cross-Encoder /rerank mock server with composite blending
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"results": []map[string]any{
				{"index": 2, "relevance_score": 0.96},
				{"index": 0, "relevance_score": 0.12},
				{"index": 1, "relevance_score": 0.25},
			},
		})
	}))
	defer srv.Close()

	// Note: callRemoteRerankScores enforces SSRF guard on 127.0.0.1, so verify blendCompositeScores directly
	blended := blendCompositeScores(candidates, map[int]float64{2: 0.96, 1: 0.25, 0: 0.12}, 0.65)
	if blended[0].Index != 2 {
		t.Fatalf("expected blended top index 2, got %+v", blended)
	}
}

func TestResolveParentHitsDeduplicatesParentAndChildren(t *testing.T) {
	parentBody := "Full 10-K revenue table: FY2019 $12,450M, FY2018 $11,200M."
	hits := []RankedHit{
		{ChunkID: "chk-p1", DocumentID: "doc-1", Content: parentBody, Score: 0.80, MatchType: "keyword"},
		{ChunkID: "chk-c1", DocumentID: "doc-1", Content: "FY2019 $12,450M", Score: 0.92, MatchType: "hybrid"},
		{ChunkID: "chk-c2", DocumentID: "doc-1", Content: "FY2018 $11,200M", Score: 0.75, MatchType: "vector"},
		{ChunkID: "chk-other", DocumentID: "doc-2", Content: "Unrelated footnote", Score: 0.60, MatchType: "vector"},
	}
	extra := map[string]chunkResolveMeta{
		"chk-p1":    {chunkType: "parent"},
		"chk-c1":    {chunkType: "child", parentChunkID: "chk-p1"},
		"chk-c2":    {chunkType: "child", parentChunkID: "chk-p1"},
		"chk-other": {chunkType: "text"},
	}
	parentContents := map[string]string{
		"chk-p1": parentBody,
	}

	out := resolveParentHitsWithMeta(hits, extra, parentContents, 1.3)
	if len(out) != 2 {
		t.Fatalf("expected 2 deduplicated hits (1 canonical parent + 1 unrelated text), got %d: %+v", len(out), out)
	}
	if out[0].Content != parentBody || out[0].Score != 0.92 || !out[0].ParentResolved {
		t.Fatalf("expected merged parent hit with max score 0.92 and ParentResolved=true, got %+v", out[0])
	}
	if out[1].ChunkID != "chk-other" {
		t.Fatalf("expected second hit to be chk-other, got %+v", out[1])
	}

	// Also verify reverse arrival order (child first, then raw parent)
	hitsRev := []RankedHit{
		{ChunkID: "chk-c2", DocumentID: "doc-1", Content: "FY2018 $11,200M", Score: 0.70, MatchType: "vector"},
		{ChunkID: "chk-p1", DocumentID: "doc-1", Content: parentBody, Score: 0.88, MatchType: "keyword"},
	}
	outRev := resolveParentHitsWithMeta(hitsRev, extra, parentContents, 1.3)
	if len(outRev) != 1 || outRev[0].Score != 0.88 || !outRev[0].ParentResolved {
		t.Fatalf("expected reverse arrival deduplication to yield 1 hit with score 0.88, got %+v", outRev)
	}
}
