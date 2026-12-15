package drivers

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestEscapeLikePatternAndFormatVectorSanitization(t *testing.T) {
	got := escapeLikePattern(`100%_test\path`)
	want := `100\%\_test\\path`
	if got != want {
		t.Fatalf("escapeLikePattern: got %q, want %q", got, want)
	}

	vecStr := formatVector([]float32{0.5, float32(math.NaN()), float32(math.Inf(1)), float32(math.Inf(-1)), -0.25})
	if strings.Contains(vecStr, "NaN") || strings.Contains(vecStr, "Inf") {
		t.Fatalf("formatVector emitted non-finite SQL vector literal: %s", vecStr)
	}
	if vecStr != "[0.5,0,0,0,-0.25]" {
		t.Fatalf("unexpected formatVector output: %s", vecStr)
	}
}

func TestFuseRRFDedupHybridFAQAndNaNGuard(t *testing.T) {
	vecHits := []RankedHit{
		{ChunkID: "c1", Title: "差旅制度", Content: "一线城市住宿 550 元", VectorScore: 0.92},
		// Duplicate c1 at lower rank must NOT overwrite rank 1 or downgrade VectorScore
		{ChunkID: "c1", Title: "差旅制度", Content: "一线城市住宿 550 元", VectorScore: 0.40},
		{ChunkID: "c2", Title: "报销FAQ", Content: "发票抬头与税号", DocType: "faq", VectorScore: math.NaN()},
	}
	kwHits := []RankedHit{
		{ChunkID: "c2", Title: "报销FAQ", Content: "发票抬头与税号", DocType: "faq", KeywordScore: 0.85},
		{ChunkID: "c3", Title: "采购制度", Content: "采购审批流程", KeywordScore: 1.5}, // >1 clamped to 1.0
	}

	fused := FuseRRF(vecHits, kwHits, 0.65, 0.35, 1.25)
	if len(fused) != 3 {
		t.Fatalf("expected 3 unique chunks, got %d", len(fused))
	}
	byID := map[string]RankedHit{}
	for _, h := range fused {
		if math.IsNaN(h.Score) || h.Score < 0 || h.Score > 1 {
			t.Fatalf("invalid composite score on %s: %v", h.ChunkID, h.Score)
		}
		byID[h.ChunkID] = h
	}
	if byID["c1"].VectorScore < 0.91 {
		t.Fatalf("duplicate c1 overwrote best vector score: got %v", byID["c1"].VectorScore)
	}
	if byID["c2"].MatchType != "hybrid" || !byID["c2"].FAQBoosted {
		t.Fatalf("expected c2 to be hybrid + FAQBoosted, got match=%s faq=%v", byID["c2"].MatchType, byID["c2"].FAQBoosted)
	}
	if byID["c3"].KeywordScore != 1.0 {
		t.Fatalf("expected >1 keyword score clamped to 1.0, got %v", byID["c3"].KeywordScore)
	}
}

func TestSelectMMRDiversityAndFilterDegradation(t *testing.T) {
	cands := []RankedHit{
		{ChunkID: "a1", Content: "北京上海深圳一线城市出差住宿上限550元每晚", Score: 0.90},
		{ChunkID: "a2", Content: "北京上海深圳一线城市出差住宿上限550元每晚含税", Score: 0.89},
		{ChunkID: "b1", Content: "企业财务报销需要发票抬头与电子发票归档审批", Score: 0.82},
	}
	picked := SelectMMR(cands, 2, 0.5)
	if len(picked) != 2 {
		t.Fatalf("expected 2 MMR results, got %d", len(picked))
	}
	if picked[0].ChunkID != "a1" || picked[1].ChunkID != "b1" {
		t.Fatalf("MMR failed to diversify near-duplicate chunks: got [%s, %s]", picked[0].ChunkID, picked[1].ChunkID)
	}
	if empty := SelectMMR(cands, 0, 0.7); len(empty) != 0 {
		t.Fatalf("expected empty slice for topK=0")
	}

	// Degradation test: strict 0.85 drops all -> degrades to 0.595 -> keeps 0.62 hit; garbage <0.12 dropped
	low := []RankedHit{{ChunkID: "x", Score: 0.62}}
	if res := FilterWithDegradation(low, 0.85); len(res) != 1 {
		t.Fatalf("expected graceful degradation to keep 0.62 hit, got %d", len(res))
	}
	garbage := []RankedHit{{ChunkID: "g", Score: 0.05}}
	if res := FilterWithDegradation(garbage, 0.5); len(res) != 0 {
		t.Fatalf("expected garbage hit <0.12 to be rejected, got %d", len(res))
	}
}

func TestExternalRerankerAndEmbeddingSSRFAndClamping(t *testing.T) {
	// 1. SSRF blocks cloud metadata & internal Docker infra
	for _, bad := range []string{"http://169.254.169.254/latest", "http://corpdock-rustfs:9000"} {
		er := &ExternalReranker{BaseURL: bad, APIKey: "tok", Model: "bge-reranker"}
		if _, err := er.Rerank(context.Background(), "q", []RankedHit{{ChunkID: "c1", Content: "a"}}, 1); err == nil {
			t.Fatalf("expected ExternalReranker SSRF block for %s", bad)
		}
		emb := &OpenAICompatEmbedding{BaseURL: bad, APIKey: "tok", Model: "text-embedding-3-small"}
		if _, err := emb.Embed(context.Background(), []string{"hello"}); err == nil {
			t.Fatalf("expected OpenAICompatEmbedding SSRF block for %s", bad)
		}
	}

	// 2. Real httptest reranker returning out-of-range logit score gets clamped cleanly to [0, 1]
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/rerank") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"results": []map[string]any{
				{"index": 1, "relevance_score": 4.2},
				{"index": 0, "relevance_score": -1.5},
			},
		})
	}))
	defer ts.Close()

	er := &ExternalReranker{BaseURL: ts.URL, APIKey: "tok", Model: "bge-reranker", HTTP: ts.Client()}
	out, err := er.Rerank(context.Background(), "住宿标准", []RankedHit{
		{ChunkID: "c0", Content: "无关内容", Score: 0.5},
		{ChunkID: "c1", Content: "一线城市住宿 550 元", Score: 0.4},
	}, 2)
	if err != nil {
		t.Fatalf("unexpected rerank error: %v", err)
	}
	if len(out) != 2 || out[0].ChunkID != "c1" {
		t.Fatalf("expected c1 ranked first, got %+v", out)
	}
	if out[0].RerankScore != 1.0 || out[1].RerankScore != 0.0 {
		t.Fatalf("expected logit scores clamped to 1.0/0.0, got %v / %v", out[0].RerankScore, out[1].RerankScore)
	}
}

func TestCompositeRerankerLocalAndOffModes(t *testing.T) {
	cr := NewCompositeReranker(nil, nil)
	cands := []core.RerankCandidate{
		{ID: "c0", Text: "公司园区停车与班车时刻表", RetrievalScore: 0.70},
		{ID: "c1", Text: "2026年北京一线城市出差住宿上限标准为550元/晚", RetrievalScore: 0.65},
	}
	offScores, drvOff, err := cr.RerankWithMode(context.Background(), "北京出差住宿上限", cands, "off", "", "")
	if err != nil || drvOff != "off" || len(offScores) != 2 {
		t.Fatalf("off mode failed: drv=%s err=%v len=%d", drvOff, err, len(offScores))
	}
	localScores, drvLocal, err := cr.RerankWithMode(context.Background(), "北京出差住宿上限", cands, "auto", "", "")
	if err != nil || drvLocal != "local-composite" || len(localScores) != 2 {
		t.Fatalf("local fallback failed: drv=%s err=%v", drvLocal, err)
	}
	if localScores[0].Index != 1 {
		t.Fatalf("expected local reranker to promote exact-match c1 to top, got idx=%d", localScores[0].Index)
	}
}

func TestFAQHelpersHTMLCleanerAndGraphEngine(t *testing.T) {
	// FAQ negative questions MUST NOT leak into embedded text!
	embText := BuildFAQEmbeddingText("如何申请年假？", []string{"年假怎么请"}, []string{"在 OA 提交流程"})
	if !strings.Contains(embText, "如何申请年假") || !strings.Contains(embText, "年假怎么请") {
		t.Fatalf("missing standard/similar questions in FAQ embedding text: %s", embText)
	}
	h1 := FAQContentHash("如何申请年假？", []string{"B", "A"}, []string{"答1"})
	h2 := FAQContentHash("如何申请年假", []string{"a", "b"}, []string{"答1"})
	if h1 != h2 {
		t.Fatalf("FAQContentHash should be invariant to punctuation/order: %s vs %s", h1, h2)
	}
	if !MatchesNegativeQuestion("病假怎么请？", []string{"病假怎么请"}) {
		t.Fatalf("expected negative question match to suppress FAQ")
	}
	if MatchesNegativeQuestion("年假天数计算", []string{"病假怎么请"}) {
		t.Fatalf("unrelated query should not match negative question")
	}

	// HTML to Markdown cleaning strips script/style/nav/footer
	title, md := CleanHTMLToMarkdown(`<html><head><title>差旅规范</title><script>evil()</script></head><body><nav>menu</nav><h2>住宿标准</h2><p>一线城市 <b>550元</b></p><li>需发票</li><footer>copyright</footer></body></html>`)
	if title != "差旅规范" || strings.Contains(md, "evil()") || strings.Contains(md, "copyright") || !strings.Contains(md, "## 住宿标准") {
		t.Fatalf("CleanHTMLToMarkdown unexpected output: title=%q md=%q", title, md)
	}

	// Custom separator chunking & NeedsQueryRewrite
	chunks, _, _ := ChunkWithCustomSeparator("guide.md", "# 第一段\n内容A\n---\n# 第二段\n内容B", "---", 400, 50)
	if len(chunks) != 2 {
		t.Fatalf("expected 2 chunks with custom separator, got %d", len(chunks))
	}
	hist := []*schema.Message{schema.UserMessage("北京出差住宿标准是多少")}
	if !NeedsQueryRewrite("那二线城市呢？", hist) {
		t.Fatalf("expected follow-up pronoun query to trigger rewrite")
	}
	if NeedsQueryRewrite("请问企业报销制度里面关于差旅机票舱位审批与发票合规归档的具体条款是什么？", hist) {
		t.Fatalf("long standalone query should not trigger rewrite")
	}

	// Knowledge Graph deterministic + LLM JSON + Alias Dedup + Query terms
	detEnts, detRels := ExtractKnowledgeGraphDeterministic("kb-1", "doc-1", "差旅.md", "# 住宿规定\n**住宿审批**：需财务主管审批\n一线城市住宿上限：550元\nQ: 发票抬头是什么？")
	if len(detEnts) < 4 || len(detRels) < 3 {
		t.Fatalf("deterministic KG extraction too sparse: ents=%d rels=%d", len(detEnts), len(detRels))
	}
	llmRaw := "```json\n{\"entities\":[{\"name\":\"财务部\",\"entity_type\":\"部门\",\"aliases\":[\"Finance\"]},{\"name\":\"Finance\",\"entity_type\":\"department\",\"description\":\"负责报销审核\"}],\"relations\":[{\"source\":\"Finance\",\"relation\":\"审核\",\"target\":\"差旅报销\",\"evidence\":\"财务部负责报销审核\",\"weight\":2.0},{\"source\":\"财务部\",\"relation\":\"自环\",\"target\":\"Finance\"}]}\n```"
	ents, rels, err := ParseLLMGraphJSON("kb-1", "doc-1", llmRaw, []string{"chk-1"})
	if err != nil {
		t.Fatalf("ParseLLMGraphJSON failed: %v", err)
	}
	mEnts, mRels := deduplicateGraph(ents, rels)
	if len(mEnts) != 2 {
		t.Fatalf("expected alias 'Finance' merged into '财务部' leaving 2 entities, got %d: %+v", len(mEnts), mEnts)
	}
	if len(mRels) != 1 || mRels[0].SourceEntity != "财务部" {
		t.Fatalf("expected self-loop dropped & source canonicalized to '财务部', got %+v", mRels)
	}
	terms := extractQueryTerms("北京出差住宿标准怎么报销？")
	if len(terms) < 3 {
		t.Fatalf("expected multiple CJK query sub-terms, got %v", terms)
	}
}

func TestLightRAGClientMockAndSSRFGuard(t *testing.T) {
	// SSRF guard
	bad := NewLightRAGClient("http://169.254.169.254/latest", "k")
	if _, err := bad.HealthCheck(context.Background()); err == nil {
		t.Fatalf("expected LightRAGClient SSRF block")
	}

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			_, _ = w.Write([]byte(`{"status":"ok"}`))
		case "/documents/text":
			_, _ = w.Write([]byte(`{"ok":true}`))
		case "/query":
			_, _ = w.Write([]byte(`{"response":"北京出差住宿上限550元"}`))
		case "/graphs":
			_, _ = w.Write([]byte(`{"nodes":[{"id":"北京","labels":["location"],"properties":{"description":"一线城市"}}],"edges":[{"id":"e1","source":"北京","target":"550元","type":"住宿上限","properties":{"description":"差旅制度"}}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	lr := NewLightRAGClient(ts.URL, "secret-token")
	if h, err := lr.HealthCheck(context.Background()); err != nil || !strings.Contains(h, "ok") {
		t.Fatalf("HealthCheck failed: %s %v", h, err)
	}
	if err := lr.InsertText(context.Background(), "hello", "desc"); err != nil {
		t.Fatalf("InsertText failed: %v", err)
	}
	if ans, err := lr.Query(context.Background(), "住宿", "hybrid"); err != nil || !strings.Contains(ans, "550") {
		t.Fatalf("Query failed: %s %v", ans, err)
	}
	ents, rels, err := lr.FetchGraphSnapshot(context.Background(), "kb-1", "*", 2, 50)
	if err != nil || len(ents) != 1 || len(rels) != 1 {
		t.Fatalf("FetchGraphSnapshot failed: ents=%d rels=%d err=%v", len(ents), len(rels), err)
	}
}

func TestOpenAICompatEmbedding_BatchRetryOn429And503(t *testing.T) {
	attempts := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		if attempts == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":"rate limit"}`))
			return
		}
		if attempts == 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"error":"upstream busy"}`))
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"embedding":[0.1,0.2]},{"embedding":[0.2,0.3]},{"embedding":[0.3,0.4]},{"embedding":[0.4,0.5]},{"embedding":[0.5,0.6]}]}`))
	}))
	defer ts.Close()

	emb := &OpenAICompatEmbedding{BaseURL: ts.URL, APIKey: "k", Model: "bge-m3", Dims: 2}
	vecs, err := emb.Embed(context.Background(), []string{"c1", "c2", "c3", "c4", "c5"})
	if err != nil {
		t.Fatalf("expected 5-chunk batch to succeed on attempt 3 after 429+503, got err=%v", err)
	}
	if len(vecs) != 5 || attempts != 3 {
		t.Fatalf("expected 5 vectors and 3 attempts, got vecs=%d attempts=%d", len(vecs), attempts)
	}
}
