package drivers

import (
	"strings"
	"testing"
	"time"
)

func TestChunkMarkdownHeaderAwareAndOverlap(t *testing.T) {
	md := "# 2026差旅制度\n\n## 1. 住宿标准\n一线城市住宿标准上限550元每晚，二线城市上限400元每晚。\n\n## 2. 报销审批\n单笔超过2000元必须由财务主管复核并提交总经理审批。"
	chunks, headings, summary := ChunkMarkdownHeaderAware("2026差旅制度.md", md, 200, 30)
	if len(chunks) != 2 {
		t.Fatalf("expected 2 section chunks, got %d", len(chunks))
	}
	if !strings.Contains(chunks[0].HeadingPath, "1. 住宿标准") || !strings.Contains(chunks[0].Content, "§ 2026差旅制度 > 1. 住宿标准") {
		t.Fatalf("expected heading breadcrumb in chunk[0], got path=%q content=%q", chunks[0].HeadingPath, chunks[0].Content)
	}
	if len(headings) != 3 {
		t.Fatalf("expected 3 TOC headings, got %v", headings)
	}
	if summary == "" {
		t.Fatal("expected non-empty auto summary")
	}

	// Verify overlap on long single paragraph
	longPara := strings.Repeat("这是企业采购合规测试长段落内容，需要验证滑窗重叠切片保留上下文。", 25)
	longChunks, _, _ := ChunkMarkdownHeaderAware("long.md", "# 采购\n\n"+longPara, 180, 40)
	if len(longChunks) < 3 {
		t.Fatalf("expected >=3 overlapping chunks, got %d", len(longChunks))
	}
}

func TestParseFAQTextCSVAndMarkdown(t *testing.T) {
	mdFAQ := "Q: 公司WiFi密码是什么？\nA: 办公WiFi为CorpDock-5G，入职邮件发放。\n\n问：报销多久打款？\n答：每周五统一打款。"
	pairs := ParseFAQText(mdFAQ)
	if len(pairs) != 2 || pairs[0].Question != "公司WiFi密码是什么？" || !strings.Contains(pairs[1].Answer, "每周五") {
		t.Fatalf("unexpected MD FAQ parse: %+v", pairs)
	}

	csvFAQ := "问题,答案,分类\n\"年假怎么算？\",\"满1年享5天年假\",HR\n\"开票税号？\",\"91310115MA1K\",财务"
	pairs2 := ParseFAQText(csvFAQ)
	if len(pairs2) != 2 || pairs2[0].Category != "HR" {
		t.Fatalf("unexpected CSV FAQ parse: %+v", pairs2)
	}
}

func TestFuseRRFAndMMRDiversityAndFAQBoost(t *testing.T) {
	vec := []RankedHit{
		{ChunkID: "c1", Content: "北京一线城市住宿上限550元每晚，需提供酒店发票。", VectorScore: 0.90, DocType: "document"},
		{ChunkID: "c2", Content: "北京一线城市住宿上限550元每晚，需提供正规酒店发票。", VectorScore: 0.89, DocType: "document"}, // near-duplicate of c1!
		{ChunkID: "c3", Content: "单笔2000元以上报销需财务主管和总经理审批。", VectorScore: 0.82, DocType: "document"},
	}
	kw := []RankedHit{
		{ChunkID: "c-faq", Content: "【FAQ 问】北京住宿标准？【FAQ 答】550元/晚。", KeywordScore: 0.85, DocType: "faq"},
		{ChunkID: "c1", Content: "北京一线城市住宿上限550元每晚，需提供酒店发票。", KeywordScore: 0.80, DocType: "document"},
	}

	fused := FuseRRF(vec, kw, 0.65, 0.35, 1.25)
	if len(fused) != 4 {
		t.Fatalf("expected 4 fused hits, got %d", len(fused))
	}
	// c1 appears in both vector & keyword lists -> MatchType must be "hybrid"
	var foundHybrid, foundFAQBoost bool
	for _, h := range fused {
		if h.ChunkID == "c1" && h.MatchType == "hybrid" {
			foundHybrid = true
		}
		if h.ChunkID == "c-faq" && h.FAQBoosted {
			foundFAQBoost = true
		}
	}
	if !foundHybrid || !foundFAQBoost {
		t.Fatalf("expected hybrid match and FAQ boost, got %+v", fused)
	}

	// MMR with topK=2 over [c1, c2 (dup), c3] must pick c1 and c3 (pushing duplicate c2 behind diverse c3!)
	mmr := SelectMMR(vec, 2, 0.5)
	if len(mmr) != 2 || mmr[0].ChunkID != "c1" || mmr[1].ChunkID != "c3" {
		t.Fatalf("expected MMR to diversify and pick [c1, c3], got [%s, %s]", mmr[0].ChunkID, mmr[1].ChunkID)
	}

	// Threshold degradation must not return empty when candidate is 0.25 and threshold is 0.32
	deg := FilterWithDegradation([]RankedHit{{ChunkID: "x", Score: 0.25}}, 0.32)
	if len(deg) != 1 {
		t.Fatalf("expected degraded threshold to rescue 0.25 hit, got %d", len(deg))
	}
}

func TestExtractHeadingsAndSummaryStripsMarkdownImages(t *testing.T) {
	md := "# 扫描件容灾规范\n\n- ![scanned_page_1.jpg](/api/v1/storage/download?key=kb-images%2Fdoc1%2Fp1.jpg&inline=1)\n\n## 文档插图多模态理解 (VLM)\n核心 API 可用性 SLA 目标为 99.95%，RTO 不超过 15 分钟。"
	headings, summary := extractHeadingsAndSummary(md)
	if len(headings) != 2 {
		t.Fatalf("expected 2 headings, got %v", headings)
	}
	if strings.Contains(summary, "![") || strings.Contains(summary, "/api/v1/storage") {
		t.Fatalf("summary must not leak raw markdown image syntax, got: %q", summary)
	}
	if !strings.Contains(summary, "99.95%") || !strings.Contains(summary, "15 分钟") {
		t.Fatalf("expected real VLM body text in summary, got: %q", summary)
	}

	_, _, chunkerSummary := ChunkMarkdownHeaderAware("scanned.pdf", md, 200, 30)
	if strings.Contains(chunkerSummary, "![") || strings.Contains(chunkerSummary, "/api/v1/storage") {
		t.Fatalf("chunker summary must not leak raw markdown image syntax, got: %q", chunkerSummary)
	}
}

func TestTruncateRerankRunes_UTF8Safe(t *testing.T) {
	zh := strings.Repeat("企坞检索精排超长测试句子", 100) // 1200 runes
	got := truncateRerankRunes(zh, 800)
	if len([]rune(got)) != 800 {
		t.Fatalf("expected 800 runes, got %d", len([]rune(got)))
	}
	if !strings.HasPrefix(zh, got) {
		t.Fatalf("truncated string should be an exact rune prefix")
	}
	short := "短查询"
	if truncateRerankRunes(short, 800) != short {
		t.Fatalf("short string should remain untouched")
	}
}

func TestRerankCooldown_TripsClearsAndExpires(t *testing.T) {
	key := "https://rerank.example/v1/rerank|bge-reranker-v2-m3"
	clearRerankCooldown(key)
	if _, active := checkRerankCooldown(key); active {
		t.Fatalf("cooldown should not be active initially")
	}
	tripRerankCooldown(key, 60*time.Millisecond)
	if rem, active := checkRerankCooldown(key); !active || rem <= 0 {
		t.Fatalf("cooldown should be active right after trip, got active=%v rem=%v", active, rem)
	}
	time.Sleep(75 * time.Millisecond)
	if _, active := checkRerankCooldown(key); active {
		t.Fatalf("cooldown should auto-expire after duration")
	}
	tripRerankCooldown(key, 5*time.Second)
	clearRerankCooldown(key)
	if _, active := checkRerankCooldown(key); active {
		t.Fatalf("cooldown should be cleared immediately on clearRerankCooldown")
	}
}
