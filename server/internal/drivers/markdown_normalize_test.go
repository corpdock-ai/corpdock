package drivers

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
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

func buildTestXLSX(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string) {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	add("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="损益表_Income" sheetId="1" r:id="rId1"/>
    <sheet name="区域分部_Regions" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`)
	add("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>`)
	add("xl/sharedStrings.xml", `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>指标</t></si>
  <si><t>2025财年</t></si>
  <si><t>总营收</t></si>
  <si><t>区域</t></si>
  <si><t>续约率</t></si>
  <si><r><t>华东</t></r><r><t>大区</t></r></si>
</sst>`)
	add("xl/worksheets/sheet1.xml", `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>17620.8</v></c></row>
  </sheetData>
</worksheet>`)
	add("xl/worksheets/sheet2.xml", `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>3</v></c><c r="B1" t="s"><v>4</v></c></row>
    <row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="inlineStr"><is><t>124.5%</t></is></c></row>
  </sheetData>
</worksheet>`)
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestParseXLSXToMarkdown_MultiSheetAndSparseColumns(t *testing.T) {
	md, ok := ParseXLSXToMarkdown(buildTestXLSX(t))
	if !ok {
		t.Fatalf("expected valid multi-sheet xlsx parse")
	}
	for _, want := range []string{
		"## 工作表：损益表_Income",
		"| 指标 |  | 2025财年 |",
		"| --- | --- | --- |",
		"| 总营收 |  | 17620.8 |",
		"## 工作表：区域分部_Regions",
		"| 区域 | 续约率 |",
		"| 华东大区 | 124.5% |",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("expected %q in markdown:\n%s", want, md)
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
