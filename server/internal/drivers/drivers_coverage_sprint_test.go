package drivers

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
)

func TestRightPathToolsCatalogAndHelpers(t *testing.T) {
	cat := RightPathToolsCatalog()
	if len(cat) != 33 {
		t.Fatalf("expected exactly 33 built-in Right-Path tools, got %d", len(cat))
	}
	seen := map[string]bool{}
	for _, spec := range cat {
		if spec.ID == "" || spec.Label == "" || spec.Category == "" {
			t.Fatalf("incomplete tool spec: %+v", spec)
		}
		if seen[spec.ID] {
			t.Fatalf("duplicate tool ID in catalog: %s", spec.ID)
		}
		seen[spec.ID] = true
	}

	// intFromAny across all JSON/Go numeric & string types
	if intFromAny(float64(12), 1) != 12 || intFromAny(int(7), 1) != 7 || intFromAny(int64(9), 1) != 9 ||
		intFromAny(" 42 ", 1) != 42 || intFromAny("nan", 5) != 5 || intFromAny(nil, 8) != 8 {
		t.Fatalf("intFromAny conversion mismatch")
	}

	// IsReadableTextArtifact
	for _, tc := range []struct {
		fn, mt string
		want   bool
	}{
		{"report.md", "text/markdown", true},
		{"script.py", "application/octet-stream", true},
		{"data.csv", "text/csv", true},
		{"chart.png", "image/png", false},
		{"summary.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", false},
		{"doc.pdf", "application/pdf", false},
		{"raw", "application/json", true},
		{"raw", "application/octet-stream", false},
	} {
		if got := IsReadableTextArtifact(tc.fn, tc.mt); got != tc.want {
			t.Errorf("IsReadableTextArtifact(%q,%q) = %v, want %v", tc.fn, tc.mt, got, tc.want)
		}
	}

	// SliceLinesWindow bounds
	out, start, end, total := SliceLinesWindow("a\r\nb\r\nc", 1, 2)
	if total != 3 || start != 1 || end != 2 || !strings.Contains(out, "1 | a") || !strings.Contains(out, "2 | b") {
		t.Fatalf("SliceLinesWindow unexpected: %q (%d..%d / %d)", out, start, end, total)
	}
	eofOut, _, _, _ := SliceLinesWindow("only-one", 5, 10)
	if !strings.Contains(eofOut, "超出文件末尾") {
		t.Fatalf("expected EOF notice, got %q", eofOut)
	}
}

func TestStreamingHTTPClientAndEmbeddingKey(t *testing.T) {
	cli := NewStreamingHTTPClient()
	if cli == nil || cli.Transport == nil {
		t.Fatalf("NewStreamingHTTPClient returned nil client/transport")
	}
	k1 := buildEmbedCacheKey("https://api.example.com/v1", "bge-m3", 1024, "报销标准")
	k2 := buildEmbedCacheKey("https://api.example.com/v1", "bge-m3", 1024, "报销标准")
	k3 := buildEmbedCacheKey("https://api.example.com/v1", "text-embedding-3-small", 1024, "报销标准")
	if k1 == "" || k1 != k2 || k1 == k3 {
		t.Fatalf("buildEmbedCacheKey determinism/sensitivity failed: %q %q %q", k1, k2, k3)
	}
}

func TestDocReaderHelpersAndCatalog(t *testing.T) {
	v := crypto.NewVault("unit-test-master-key-32bytes-ok!")
	p := NewWeKnoraDocReaderParser("docreader:50051", "tok", nil, nil).WithVault(v).WithMultimodal(nil)
	if !strings.Contains(p.Name(), "docreader") {
		t.Fatalf("unexpected parser name: %q", p.Name())
	}
	catCtx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, cat, _ := p.Catalog(catCtx)
	if len(cat) != 8 {
		t.Fatalf("expected 8 parser engine cards in catalog, got %d", len(cat))
	}

	// pickEngineForExt
	if got := pickEngineForExt(".pdf", DocParseOptions{ForcedEngine: "mineru"}); got != "mineru" {
		t.Fatalf("ForcedEngine ignored: %q", got)
	}
	if got := pickEngineForExt(".pdf", DocParseOptions{Rules: []ParserEngineRule{{Extensions: []string{"pdf"}, Engine: "paddleocr_vl"}}}); got != "paddleocr_vl" {
		t.Fatalf("Rule engine ignored: %q", got)
	}
	if got := pickEngineForExt(".md", DocParseOptions{}); got != "simple" {
		t.Fatalf("expected simple for .md, got %q", got)
	}
	if got := pickEngineForExt(".docx", DocParseOptions{}); got != "builtin" {
		t.Fatalf("expected builtin for .docx, got %q", got)
	}

	// isImageExt, isAudioExt, mimeForExt, firstSlice
	if !isImageExt(".png") || !isImageExt("JPG") || isImageExt(".pdf") {
		t.Fatalf("isImageExt mismatch")
	}
	if !isAudioExt(".mp3") || !isAudioExt("wav") || isAudioExt(".txt") {
		t.Fatalf("isAudioExt mismatch")
	}
	for ext, want := range map[string]string{
		".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
		".bmp": "image/bmp", ".tiff": "image/tiff", ".png": "image/png",
	} {
		if got := mimeForExt(ext); got != want {
			t.Errorf("mimeForExt(%s) = %q, want %q", ext, got, want)
		}
	}
	if got := firstSlice([]string{"", "  "}, []string{"fallback"}); len(got) != 1 || got[0] != "fallback" {
		t.Fatalf("firstSlice fallback failed: %v", got)
	}
}

func TestWikiHelpersAndAdaptiveChunkerModes(t *testing.T) {
	if s := makeWikiSlug("  2026 企业合规_指南!  "); s == "" || strings.Contains(s, " ") {
		t.Fatalf("makeWikiSlug invalid: %q", s)
	}
	if s := makeWikiSlug("   "); !strings.HasPrefix(s, "page-") {
		t.Fatalf("empty slug should auto-generate page- prefix, got %q", s)
	}
	longSlug := makeWikiSlug(strings.Repeat("a", 80))
	if len([]rune(longSlug)) > 48 {
		t.Fatalf("slug exceeded 48 runes: %d", len([]rune(longSlug)))
	}

	summary := extractFirstSummaryLine("# Title\n> quote\n```go\ncode\n```\n这是首段正式业务摘要内容。", "fallback")
	if summary != "这是首段正式业务摘要内容。" {
		t.Fatalf("extractFirstSummaryLine = %q", summary)
	}
	if fb := extractFirstSummaryLine("# Only Heading\n> quote", "默认摘要"); fb != "默认摘要" {
		t.Fatalf("expected fallback summary, got %q", fb)
	}

	// AdaptiveChunker all strategies + parent-child mode
	ch := NewAdaptiveChunker()
	if ch.Name() == "" {
		t.Fatalf("AdaptiveChunker.Name() empty")
	}
	sampleMD := "# 第一章 差旅报销\n" + strings.Repeat("一线城市住宿上限 600 元/晚，需提供增值税专用发票。\n", 20) +
		"\n## 1.2 审批流\n" + strings.Repeat("超过 5000 元需财务总监审批。\n", 15)
	for _, strat := range []string{"auto", "heading", "heuristic", "fixed"} {
		units := ch.Split(sampleMD, core.ChunkingOptions{Strategy: strat, ChunkSize: 220, ChunkOverlap: 40})
		if len(units) == 0 {
			t.Errorf("strategy %s produced 0 chunks", strat)
		}
	}
	pcUnits := ch.Split(sampleMD, core.ChunkingOptions{
		Strategy: "auto", EnableParentChild: true, ParentChunkSize: 400, ChildChunkSize: 150, EnableContextPrefix: true,
	})
	hasParent, hasChild := false, false
	for _, u := range pcUnits {
		if u.ChunkType == "parent" {
			hasParent = true
		}
		if u.ChunkType == "child" {
			hasChild = true
		}
	}
	if !hasParent || !hasChild {
		t.Fatalf("expected both parent and child chunks, got %d total", len(pcUnits))
	}
}

func TestEinoToolBuildersIMManagerAndFallbackStubs(t *testing.T) {
	if sanitizeToolSlug("erp-order/create.v1") != "erp_order_create_v1" || sanitizeToolSlug("") != "tool" {
		t.Fatalf("sanitizeToolSlug unexpected")
	}
	if firstOrDefault(nil, "dept-root") != "dept-root" || firstOrDefault([]string{"dept-sales"}, "dept-root") != "dept-sales" {
		t.Fatalf("firstOrDefault unexpected")
	}

	eng := NewEinoAgentEngine(config.Config{}, nil, nil, nil, nil, nil, nil).WithObjectStore(nil).WithRunHub(nil)
	if !strings.Contains(eng.Name(), "eino") {
		t.Fatalf("unexpected EinoAgentEngine name: %q", eng.Name())
	}
	// buildToolInfos with full allowlist vs restricted allowlist + MCP binding
	agAll := loadedAgent{
		ID: "ag-1", SandboxEnabled: true,
		Connectors: []loadedConnector{
			{ID: "conn-1", Slug: "crm", Name: "CRM", Tools: []MCPToolDesc{{Name: "get_lead", Description: "查询线索"}}},
		},
	}
	mcpMap := map[string]boundMCPTool{}
	allInfos := eng.buildToolInfos(agAll, mcpMap)
	if len(allInfos) < 20 || len(mcpMap) != 1 {
		t.Fatalf("expected built-in + 1 MCP tool, got infos=%d mcp=%d", len(allInfos), len(mcpMap))
	}
	agRestricted := loadedAgent{ID: "ag-2", EnabledTools: []string{"kb_search"}}
	restrictedInfos := eng.buildToolInfos(agRestricted, map[string]boundMCPTool{})
	if len(restrictedInfos) != 1 {
		t.Fatalf("expected strictly 1 allowed tool, got %d", len(restrictedInfos))
	}

	// IMManager telemetry counters
	mgr := NewIMManager()
	mgr.CheckAndMarkEvent("feishu", "msg-1")
	if mgr.DedupCacheSize() != 1 {
		t.Fatalf("DedupCacheSize = %d, want 1", mgr.DedupCacheSize())
	}
	mgr.RecordSignatureRejected("feishu")
	mgr.RecordOutbound("feishu", true)
	mgr.RecordOutbound("feishu", false)

	// BrowseWebPage SSRF block
	for _, blocked := range []string{"http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:8080", "http://corpdock-rustfs:9000", "file:///etc/passwd"} {
		if _, err := BrowseWebPage(context.Background(), blocked, 2000, true); err == nil {
			t.Errorf("BrowseWebPage should block SSRF target %s", blocked)
		}
	}

	// Nil-store guards on RAG v8 helpers
	var nilPG *PGKnowledgeEngine
	hits := []RankedHit{{ChunkID: "c1", DocType: "faq"}}
	if got := nilPG.filterNegativeFAQHits(context.Background(), "q", hits); len(got) != 1 {
		t.Fatalf("nilPG filterNegativeFAQHits altered hits")
	}
	nilPG.enrichNeighborContext(context.Background(), hits, 1)

	// Fallback default stubs
	ctx := context.Background()
	sb := &DockerSandboxStub{}
	if sb.Name() == "" {
		t.Fatalf("DockerSandboxStub name empty")
	}
	rtID, _ := sb.Create(ctx, "s1", "img")
	_, _ = sb.Exec(ctx, rtID, []string{"echo", "ok"})
	_ = sb.UploadFile(ctx, rtID, "a.txt", strings.NewReader("hi"))
	rc, _ := sb.DownloadFile(ctx, rtID, "a.txt")
	_ = rc.Close()
	_, _ = sb.ListOutputs(ctx, rtID)
	_ = sb.Destroy(ctx, rtID)

	pgs := &PGVectorStub{}
	_ = pgs.IndexMarkdown(ctx, "kb", "d", "md", nil)
	_, _ = pgs.Search(ctx, "q", nil, 5)
	_ = pgs.Name()

	mk := &MarkItDownStub{}
	_, _ = mk.ParseToMarkdown(ctx, "a.md", strings.NewReader("hi"))
	_ = mk.Name()

	emb := &OpenAIEmbeddingStub{}
	if emb.Dimensions() != 1024 || emb.Name() == "" {
		t.Fatalf("OpenAIEmbeddingStub mismatch")
	}
	vecs, _ := emb.Embed(ctx, []string{"hello"})
	if len(vecs) != 1 || len(vecs[0]) != 1024 {
		t.Fatalf("OpenAIEmbeddingStub embed dimensions mismatch")
	}

	agStub := &EinoAgentStub{}
	_ = agStub.Name()
	resCh, _ := agStub.Resume(ctx, "chk-1", true, "admin")
	for range resCh {
	}
}
