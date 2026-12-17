package drivers

import (
	"archive/zip"
	"bytes"
	"mime"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/xuri/excelize/v2"
)

func TestUnescapeIntrawordMarkdownUnderscores(t *testing.T) {
	in := strings.Join([]string{
		"| 参数 | 说明 |",
		"| --- | --- |",
		`| ef\_construction | 影响 pg\_trgm 与 maintenance\_work\_mem |`,
		`保留边界转义 \_emphasized\_ 不误改`,
		"```sql",
		`SELECT 'keep\_inside\_fence' FROM kb_chunks;`,
		"```",
	}, "\n")
	got := UnescapeIntrawordMarkdownUnderscores(in)
	if !strings.Contains(got, "| ef_construction | 影响 pg_trgm 与 maintenance_work_mem |") {
		t.Fatalf("expected intraword underscores unescaped, got:\n%s", got)
	}
	if !strings.Contains(got, `保留边界转义 \_emphasized\_ 不误改`) {
		t.Fatalf("expected boundary escaped underscores preserved, got:\n%s", got)
	}
	if !strings.Contains(got, `keep\_inside\_fence`) {
		t.Fatalf("expected fenced code block untouched, got:\n%s", got)
	}
}

func TestSanitizeExtractedPDFMarkdown(t *testing.T) {
	var lines []string
	header := "→_→ 欢迎去各大电商平台选购纸质版南瓜书 《机器学习公式详解 第 2 版》 ←_←"
	for i := 0; i < 10; i++ {
		lines = append(lines, header)
		lines = append(lines, "第 "+string(rune('1'+i))+" 节正文：公式 tr(W^T S_b W) \x01 \x02 ∂W 推导")
		lines = append(lines, "6.2 对偶问题 . . . . . . . . . . 49")
		lines = append(lines, "$$")
		lines = append(lines, "w^* = (X^T X)^{-1} X^T y")
		lines = append(lines, "$$")
		lines = append(lines, "| 指标 | 数值 |")
		lines = append(lines, "| --- | --- |")
		lines = append(lines, "| AIME | 79.8% |")
	}
	in := strings.Join(lines, "\n")
	got := SanitizeExtractedPDFMarkdown(in)
	if strings.Contains(got, "\x01") || strings.Contains(got, "\x02") {
		t.Fatalf("expected PDF control chars stripped, got:\n%s", got)
	}
	if strings.Contains(got, ". . . . .") {
		t.Fatalf("expected TOC dot leaders collapsed, got:\n%s", got)
	}
	if cnt := strings.Count(got, header); cnt != 1 {
		t.Fatalf("expected repeated running header deduplicated to 1 occurrence, got %d", cnt)
	}
	if !strings.Contains(got, "w^* = (X^T X)^{-1} X^T y") {
		t.Fatalf("expected display LaTeX formula untouched")
	}
	if !strings.Contains(got, "| AIME | 79.8% |") {
		t.Fatalf("expected Markdown table untouched")
	}
}

func TestConvertHTMLTablesToMarkdown_RowspanColspan(t *testing.T) {
	in := "## 3.1 Evaluation\n\n" +
		`<table><tr><td rowspan="2">Model</td><td colspan="2">AIME 2024</td><td>MATH-500</td></tr>` +
		`<tr><td>pass@1</td><td>cons@64</td><td>pass@1</td></tr>` +
		`<tr><td>DeepSeek-R1</td><td>79.8</td><td>86.7</td><td>97.3</td></tr></table>` +
		"\n\n```html\n<table><tr><td>keep_code_fence</td></tr></table>\n```"
	got := ConvertHTMLTablesToMarkdown(in)
	if strings.Contains(got, "<td>DeepSeek-R1</td>") {
		t.Fatalf("expected HTML table outside fence converted to GFM, got:\n%s", got)
	}
	if !strings.Contains(got, "| Model | AIME 2024 | AIME 2024 | MATH-500 |") {
		t.Fatalf("expected colspan header expanded cleanly, got:\n%s", got)
	}
	if !strings.Contains(got, "| DeepSeek-R1 | 79.8 | 86.7 | 97.3 |") {
		t.Fatalf("expected data row rendered cleanly, got:\n%s", got)
	}
	if !strings.Contains(got, "<td>keep_code_fence</td>") {
		t.Fatalf("expected HTML inside fenced code block untouched, got:\n%s", got)
	}
}

func TestParseXLSXToMarkdown_ExcelizeMergedDatesFormulas(t *testing.T) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	_ = f.SetSheetName("Sheet1", "损益表_Income")
	_ = f.SetSheetRow("损益表_Income", "A1", &[]any{"大区", "日期", "指标", "增速"})
	_ = f.SetCellValue("损益表_Income", "A2", "华东大区")
	_ = f.SetCellValue("损益表_Income", "B2", time.Date(2026, 3, 15, 0, 0, 0, 0, time.UTC))
	dateStyle, _ := f.NewStyle(&excelize.Style{NumFmt: 14}) // mm-dd-yy
	_ = f.SetCellStyle("损益表_Income", "B2", "B2", dateStyle)
	_ = f.SetCellValue("损益表_Income", "C2", "云服务 ARR")
	pctStyle, _ := f.NewStyle(&excelize.Style{NumFmt: 10}) // 0.00%
	_ = f.SetCellValue("损益表_Income", "D2", 0.416)
	_ = f.SetCellStyle("损益表_Income", "D2", "D2", pctStyle)

	// Vertically merged category cell A2:A3 -> row 3 should inherit "华东大区"!
	_ = f.MergeCell("损益表_Income", "A2", "A3")
	_ = f.SetCellValue("损益表_Income", "B3", "2026-04-01")
	_ = f.SetCellValue("损益表_Income", "C3", "私有化许可")
	_ = f.SetCellValue("损益表_Income", "D3", "18.3%")

	_, _ = f.NewSheet("区域配额")
	_ = f.SetSheetRow("区域配额", "A1", &[]any{"套餐", "RTO"})
	_ = f.SetSheetRow("区域配额", "A2", &[]any{"金融双活", "5分钟"})

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatal(err)
	}
	md, ok := ParseXLSXToMarkdown(buf.Bytes())
	if !ok {
		t.Fatalf("expected excelize parse to succeed")
	}
	for _, want := range []string{
		"## 工作表：损益表_Income",
		"| 大区 | 日期 | 指标 | 增速 |",
		"41.60%",
		"| 华东大区 | 2026-04-01 | 私有化许可 | 18.3% |",
		"## 工作表：区域配额",
		"| 金融双活 | 5分钟 |",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("expected %q in markdown:\n%s", want, md)
		}
	}
	// Verify Excel date serial number was formatted as a date (not raw 46096)
	if strings.Contains(md, "46096") {
		t.Fatalf("expected formatted Excel date instead of raw serial 46096:\n%s", md)
	}
}

func TestCleanHTMLToMarkdown_TablesCodeAndNoiseStripping(t *testing.T) {
	rawHTML := `<!doctype html><html><head><title>pgvector 调优手册</title>
	<style>.hidden{display:none}</style>
	<script>const SECRET="NEVER_LEAK_ME";</script></head>
	<body>
	  <nav><a href="/">首页</a> | <a href="/login">登录</a></nav>
	  <main>
	    <h1>pgvector HNSW 调优</h1>
	    <table><thead><tr><th>参数</th><th>推荐值</th></tr></thead>
	    <tbody><tr><td>ef_construction</td><td>128</td></tr></tbody></table>
	    <pre><code class="language-sql">SET LOCAL hnsw.ef_search = 80;</code></pre>
	  </main>
	  <footer>Copyright 2026</footer>
	</body></html>`
	title, md := CleanHTMLToMarkdown(rawHTML)
	if title != "pgvector 调优手册" {
		t.Fatalf("unexpected title: %q", title)
	}
	for _, forbidden := range []string{"NEVER_LEAK_ME", ".hidden", "登录", "Copyright 2026"} {
		if strings.Contains(md, forbidden) {
			t.Fatalf("expected %q stripped from markdown:\n%s", forbidden, md)
		}
	}
	for _, want := range []string{"ef_construction", "推荐值", "```sql", "SET LOCAL hnsw.ef_search = 80;"} {
		if !strings.Contains(md, want) {
			t.Fatalf("expected %q preserved in markdown:\n%s", want, md)
		}
	}
}

func TestExtractKeywords_GSEChineseCompound(t *testing.T) {
	kws := extractKeywords("金融专属私有化套餐故障恢复目标是多少？")
	joined := strings.Join(kws, " ")
	for _, want := range []string{"金融", "私有化", "故障", "恢复"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected gse Chinese segmentation to preserve %q, got %v", want, kws)
		}
	}
}

func TestParseXMindToMarkdown_ZenJSON(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("content.json")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte(`[{
		"id":"s1","title":"Q4规划",
		"rootTopic":{
			"title":"企坞 CorpDock 2026 路线图",
			"notes":{"plain":{"content":"仅聚焦 PC 桌面端高密度工作台"}},
			"children":{"attached":[
				{"title":"RAG 检索升级","children":{"attached":[
					{"title":"Excel 多表解析"},
					{"title":"父子分层去重"}
				]}}
			]}
		}
	}]`))
	_ = zw.Close()

	md, ok := ParseXMindToMarkdown(buf.Bytes())
	if !ok {
		t.Fatalf("expected valid xmind parse")
	}
	for _, want := range []string{"# 企坞 CorpDock 2026 路线图", "> 备注：仅聚焦 PC 桌面端高密度工作台", "## RAG 检索升级", "### Excel 多表解析", "### 父子分层去重"} {
		if !strings.Contains(md, want) {
			t.Fatalf("expected %q in xmind markdown:\n%s", want, md)
		}
	}
}

func TestFilterTinyDecorativeImages(t *testing.T) {
	in := []core.ParsedImageAsset{
		{Filename: "spacer.jpg", Data: make([]byte, 405)},
		{Filename: "chart.png", Data: make([]byte, 86135)},
		{Filename: "url_only.jpg", PublicURL: "/api/v1/storage/download?key=x"},
	}
	out := FilterTinyDecorativeImages(in)
	if len(out) != 2 || out[0].Filename != "chart.png" || out[1].Filename != "url_only.jpg" {
		t.Fatalf("expected tiny 405B decorative image filtered out, got %+v", out)
	}
}

func TestParseCSVToMarkdown_TablesAndDelimiter(t *testing.T) {
	csvData := []byte("\xEF\xBB\xBF订单号,客户名称,金额(万元)\nORD-1,星辰智造,128.5\nORD-2,\"蓝海|生物\",92.0\n")
	md, ok := ParseCSVToMarkdown(csvData)
	if !ok {
		t.Fatalf("expected csv parse success")
	}
	for _, want := range []string{"| 订单号 | 客户名称 | 金额(万元) |", "| --- | --- | --- |", "| ORD-1 | 星辰智造 | 128.5 |", `蓝海\|生物`} {
		if !strings.Contains(md, want) {
			t.Fatalf("expected %q in CSV markdown:\n%s", want, md)
		}
	}
}

func TestParseEPUBToMarkdown_SpineOrder(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string) {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(content))
	}
	add("META-INF/container.xml", `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`)
	add("OEBPS/content.opf", `<package><metadata><title>企业知识工程指南</title></metadata><manifest><item id="c2" href="ch2.xhtml"/><item id="c1" href="ch1.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`)
	add("OEBPS/ch1.xhtml", `<html><body><h2>第一章：混合检索</h2><p>支持 pgvector 与 RRF 融合。</p></body></html>`)
	add("OEBPS/ch2.xhtml", `<html><body><h2>第二章：权限隔离</h2><p>严格执行部门 RBAC。</p></body></html>`)
	_ = zw.Close()

	md, ok := ParseEPUBToMarkdown(buf.Bytes())
	if !ok {
		t.Fatalf("expected epub parse success")
	}
	idx1 := strings.Index(md, "第一章：混合检索")
	idx2 := strings.Index(md, "第二章：权限隔离")
	if !strings.Contains(md, "# 企业知识工程指南") || idx1 < 0 || idx2 < 0 || idx1 > idx2 {
		t.Fatalf("expected spine reading order (ch1 before ch2), got:\n%s", md)
	}
}

func TestCleanWebPageToMarkdown_ReadabilityArticleExtraction(t *testing.T) {
	// Long realistic web page with noisy sidebar/footer + rich main article
	bodyParas := strings.Repeat("<p>Enterprise Retrieval-Augmented Generation combines dense vector embeddings with BM25 lexical matching and cross-encoder reranking to achieve high precision grounded answers across multi-format documents.</p>\n", 8)
	rawHTML := `<!doctype html><html><head><title>Enterprise RAG Guide</title></head><body>` +
		`<header><nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav></header>` +
		`<aside class="sidebar"><div>Subscribe to our weekly newsletter spam banner!</div></aside>` +
		`<main><article><h1>Enterprise RAG Architecture</h1>` + bodyParas + `</article></main>` +
		`<footer>Copyright 2026 Random Footer Noise</footer></body></html>`
	title, md := CleanWebPageToMarkdown(rawHTML, "https://docs.example.com/rag-guide")
	if title == "" || !strings.Contains(md, "Enterprise Retrieval-Augmented Generation") {
		t.Fatalf("expected readable article body, got title=%q md=%q", title, md)
	}
	if strings.Contains(md, "newsletter spam banner") {
		t.Fatalf("expected sidebar noise stripped by Readability, got:\n%s", md)
	}
}

func TestMatchesNegativeQuestion_ReorderedChineseTokens(t *testing.T) {
	negQs := []string{"如何申请访客 WiFi 密码", "访客无线网怎么连"}
	for _, shouldBlock := range []string{
		"如何申请访客 WiFi 密码？",
		"访客 WiFi 密码申请",
		"请问访客 wifi 怎么申请密码",
	} {
		if !MatchesNegativeQuestion(shouldBlock, negQs) {
			t.Fatalf("expected reordered negative query %q to be suppressed", shouldBlock)
		}
	}
	for _, shouldAllow := range []string{
		"内网远程接入失败怎么办？",
		"WireGuard VPN 端口是多少",
	} {
		if MatchesNegativeQuestion(shouldAllow, negQs) {
			t.Fatalf("expected valid VPN query %q NOT to be suppressed", shouldAllow)
		}
	}
}

func TestMergeTurnCitations_AndCleanTextForRerank(t *testing.T) {
	c1 := []map[string]any{
		{"index": 1, "chunk_id": "chk-1", "title": "A.xlsx"},
		{"index": 2, "chunk_id": "chk-2", "title": "A.xlsx"},
	}
	c2 := []map[string]any{
		{"index": 1, "chunk_id": "chk-2", "title": "A.xlsx"}, // dup
		{"index": 2, "chunk_id": "chk-3", "title": "B.xmind"},
	}
	merged := mergeTurnCitations(c1, c2)
	if len(merged) != 3 || merged[2]["index"] != 3 || merged[2]["chunk_id"] != "chk-3" {
		t.Fatalf("unexpected merged citations: %+v", merged)
	}
	cleaned := cleanTextForRerank("![架构图](/api/v1/storage/download?key=abc123)\n| A | B |\n| --- | --- |\n| [规范文档](https://example.com/long/path) | 500 QPS |")
	if strings.Contains(cleaned, "/api/v1/storage/download") || strings.Contains(cleaned, "| --- |") || !strings.Contains(cleaned, "架构图") || !strings.Contains(cleaned, "规范文档") {
		t.Fatalf("unexpected cleanTextForRerank output: %q", cleaned)
	}
}

func TestApplyPerDocDiversityCap_MultiHopAndBackfill(t *testing.T) {
	cands := []RankedHit{
		{ChunkID: "a1", DocumentID: "doc-a", Score: 0.95},
		{ChunkID: "a2", DocumentID: "doc-a", Score: 0.92},
		{ChunkID: "a3", DocumentID: "doc-a", Score: 0.90},
		{ChunkID: "a4", DocumentID: "doc-a", Score: 0.88},
		{ChunkID: "b1", DocumentID: "doc-b", Score: 0.85},
		{ChunkID: "b2", DocumentID: "doc-b", Score: 0.82},
		{ChunkID: "c1", DocumentID: "doc-c", Score: 0.78},
		{ChunkID: "d1", DocumentID: "doc-d", Score: 0.10}, // below 0.35*0.95 relevance floor
	}
	got := ApplyPerDocDiversityCap(cands, 6)
	if len(got) != 6 {
		t.Fatalf("expected 6 hits, got %d", len(got))
	}
	docs := map[string]int{}
	for _, h := range got {
		docs[h.DocumentID]++
	}
	if docs["doc-b"] < 2 || docs["doc-c"] < 1 {
		t.Fatalf("expected doc-b and doc-c promoted into top-6 for multi-hop recall, got counts=%v", docs)
	}
	if docs["doc-d"] != 0 {
		t.Fatalf("expected low-relevance doc-d NOT promoted above doc-a backfill, got counts=%v", docs)
	}
}

func TestParseMHTMLAndEMLAndHeadingAnchors(t *testing.T) {
	mhtml := strings.Join([]string{
		"From: <Saved by Chrome>",
		"Subject: " + mime.BEncoding.Encode("UTF-8", "企坞架构档案"),
		"Snapshot-Content-Location: https://docs.example.com/arch",
		"MIME-Version: 1.0",
		"Content-Type: multipart/related; boundary=\"b123\"",
		"",
		"--b123",
		"Content-Type: text/html; charset=utf-8",
		"Content-Transfer-Encoding: quoted-printable",
		"",
		"<html><body><h2>=E5=BF=AB=E9=80=9F=E4=B8=8A=E6=89=8B <a href=\"#quick\">\u200b</a></h2><p>Hybrid RAG =3D pgvector + BM25.</p></body></html>",
		"--b123--",
	}, "\r\n")
	md, ok := ParseMHTMLToMarkdown([]byte(mhtml))
	if !ok {
		t.Fatalf("expected MHTML parse ok")
	}
	if !strings.Contains(md, "企坞架构档案") || !strings.Contains(md, "快速上手") || !strings.Contains(md, "Hybrid RAG = pgvector + BM25.") {
		t.Fatalf("unexpected MHTML markdown:\n%s", md)
	}
	if strings.Contains(md, "(#quick)") {
		t.Fatalf("expected VitePress zero-width heading anchor stripped, got:\n%s", md)
	}

	eml := strings.Join([]string{
		"From: " + mime.BEncoding.Encode("UTF-8", "法务部") + " <legal@example.com>",
		"To: leo@example.com",
		"Date: Tue, 15 Dec 2026 10:00:00 +0800",
		"Subject: " + mime.BEncoding.Encode("UTF-8", "2026 合同审校确认"),
		"MIME-Version: 1.0",
		"Content-Type: text/html; charset=utf-8",
		"",
		"<html><body><p>请于 <b>周五 18:00</b> 前完成 SLA 附件签署。</p></body></html>",
	}, "\r\n")
	emlMD, ok := ParseEMLToMarkdown([]byte(eml))
	if !ok {
		t.Fatalf("expected EML parse ok")
	}
	for _, want := range []string{"# 2026 合同审校确认", "法务部", "周五 18:00", "SLA 附件签署"} {
		if !strings.Contains(emlMD, want) {
			t.Fatalf("expected %q in EML markdown:\n%s", want, emlMD)
		}
	}
}

func TestParsePPTXToMarkdown_OrderedSlidesAndNotes(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	addFile := func(name, content string) {
		f, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = f.Write([]byte(content))
	}
	// Deliberately add slide10 before slide2 to verify numeric slide sorting
	addFile("ppt/slides/slide10.xml", `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Summary Slide Ten</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`)
	addFile("ppt/slides/slide2.xml", `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Architecture Overview</a:t></a:r></a:p><a:p><a:r><a:t>BGE-M3 + HNSW</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`)
	addFile("ppt/notesSlides/notesSlide2.xml", `<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Emphasize 30 percent speedup</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`)
	_ = zw.Close()

	md, ok := ParsePPTXToMarkdown(buf.Bytes())
	if !ok {
		t.Fatalf("expected ParsePPTXToMarkdown to succeed")
	}
	idx2 := strings.Index(md, "## Slide 2")
	idx10 := strings.Index(md, "## Slide 10")
	if idx2 < 0 || idx10 < 0 || idx2 >= idx10 {
		t.Fatalf("expected Slide 2 before Slide 10, got:\n%s", md)
	}
	if !strings.Contains(md, "Architecture Overview") || !strings.Contains(md, "Emphasize 30 percent speedup") {
		t.Fatalf("expected slide text and speaker notes in output:\n%s", md)
	}
	if _, okBad := ParsePPTXToMarkdown([]byte("not a zip")); okBad {
		t.Fatalf("expected corrupt bytes to fail ParsePPTXToMarkdown")
	}
}
