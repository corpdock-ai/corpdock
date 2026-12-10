package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestChunkerV2_RecursiveFixedAndGuards(t *testing.T) {
	// 1. Recursive Chinese sentence splitting with overlap
	longCN := strings.Repeat("员工因公出差前往一线城市北京上海广州深圳，住宿报销上限为每晚600元，超标需总经理审批。", 10)
	parts := splitTextRecursive(longCN, 90, 20, []string{"\n\n", "\n", "。", "！", "？"})
	if len(parts) < 4 {
		t.Fatalf("expected >=4 recursive chunks, got %d", len(parts))
	}
	for i, p := range parts {
		if utf8.RuneCountInString(p) > 95 {
			t.Errorf("chunk %d exceeded maxChars bound: %d runes", i, utf8.RuneCountInString(p))
		}
	}

	// 2. Fixed window with zero/negative guards (must NOT infinite loop!)
	units := splitFixedWindow(strings.Repeat("测试数据12345", 80), "第一章 > 明细", 0, -5)
	if len(units) < 2 || units[0].HeadingPath != "第一章 > 明细" {
		t.Fatalf("unexpected fixed window result: len=%d", len(units))
	}
	// Overlap >= maxChars guard
	over := sliceFixedRunes(strings.Repeat("AB", 30), 20, 25)
	if len(over) != 3 {
		t.Fatalf("expected 3 slices when overlap>=maxChars, got %d", len(over))
	}
	if tailRunes("你好世界测试", 3) != "界测试" {
		t.Fatalf("unexpected tailRunes: %q", tailRunes("你好世界测试", 3))
	}
	if tailRunes("短", 10) != "短" || tailRunes("abc", 0) != "" {
		t.Fatalf("unexpected edge tailRunes")
	}
}

func TestWebSearchV2_SearXNGFallbackAndBraveAndFetchSSRF(t *testing.T) {
	// 1. SearXNG: returns empty on language=zh-CN, returns 2 items on fallback without language filter
	searxCalls := 0
	searxSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		searxCalls++
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("language") == "zh-CN" {
			_, _ = w.Write([]byte(`{"results":[]}`))
			return
		}
		_, _ = w.Write([]byte(`{"results":[{"title":"CorpDock Architecture","url":"https://github.com/corpdock-ai/corpdock","content":"Enterprise Agentic RAG platform","publishedDate":"2026-12-01"},{"title":"Extra","url":"https://example.com/2","content":"Second result"}]}`))
	}))
	defer searxSrv.Close()

	items, err := searchSearXNG(context.Background(), searxSrv.URL, "corpdock eino", 1)
	if err != nil || len(items) != 1 || searxCalls != 2 || items[0].Title != "CorpDock Architecture" {
		t.Fatalf("SearXNG fallback failed: calls=%d items=%+v err=%v", searxCalls, items, err)
	}
	if _, err := searchSearXNG(context.Background(), "http://169.254.169.254", "test", 3); err == nil {
		t.Fatalf("expected SSRF block for SearXNG metadata URL")
	}

	// 2. Brave mock
	braveSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Subscription-Token") != "brave-k" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"web":{"results":[{"title":"Go 1.26 Release","url":"https://go.dev","description":"Fast runtime","age":"1d"}]}}`))
	}))
	defer braveSrv.Close()
	bItems, err := searchBrave(context.Background(), braveSrv.URL, "brave-k", "go 1.26", 5)
	if err != nil || len(bItems) != 1 || bItems[0].Title != "Go 1.26 Release" {
		t.Fatalf("Brave search failed: %+v err=%v", bItems, err)
	}

	// 3. FetchWebPageMarkdown must block internal hosts before dialing
	if _, _, _, _, err := FetchWebPageMarkdown(context.Background(), "http://corpdock-rustfs:9000/secret", 0, 2000); err == nil {
		t.Fatalf("expected FetchWebPageMarkdown to block corpdock-rustfs")
	}
}

func TestRAGv2Pipeline_RemoteAndLLMRerankAndHeadings(t *testing.T) {
	cfg := DefaultKBFullConfig()
	if cfg.Chunking.ChunkSize <= 0 || cfg.Advanced.RerankMode == "" || !cfg.IndexRAG {
		t.Fatalf("invalid default KB config: %+v", cfg)
	}

	headings, summary := extractHeadingsAndSummary("# 差旅制度\n\n## 住宿标准\n北京每晚 600 元。\n### 超标审批\n需总监签字。")
	if len(headings) != 3 || !strings.Contains(summary, "北京每晚 600 元") {
		t.Fatalf("unexpected headings=%v summary=%q", headings, summary)
	}

	hits := []core.RerankCandidate{
		{ID: "c1", Text: "财务报销流程说明"},
		{ID: "c2", Text: "北京一线城市出差住宿上限600元"},
	}

	// Remote Rerank API mock (Jina/BGE format)
	rerankSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"results": []map[string]any{
				{"index": 1, "relevance_score": 0.96},
				{"index": 0, "relevance_score": 0.21},
			},
		})
	}))
	defer rerankSrv.Close()

	scores, err := callRemoteRerankScores(context.Background(), rerankSrv.URL, "rk-key", "bge-reranker-v2-m3", "北京住宿上限", hits)
	if err != nil || scores[1] <= scores[0] || scores[1] < 0.95 {
		t.Fatalf("callRemoteRerankScores failed: scores=%v err=%v", scores, err)
	}

	// LLM Listwise Rerank mock (OpenAI chat/completions format with markdown fence)
	llmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{
				{"message": map[string]string{"content": "```json\n[{\"i\":1,\"s\":0.94},{\"i\":0,\"s\":0.18}]\n```"}},
			},
		})
	}))
	defer llmSrv.Close()

	llmScores, err := callLLMListwiseRerank(context.Background(), llmSrv.URL, "sk-test", "deepseek-v4.1-flash", "北京住宿上限", hits)
	if err != nil || llmScores[1] <= llmScores[0] {
		t.Fatalf("callLLMListwiseRerank failed: scores=%v err=%v", llmScores, err)
	}
}
