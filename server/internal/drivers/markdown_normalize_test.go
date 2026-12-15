package drivers

import (
	"archive/zip"
	"bytes"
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
