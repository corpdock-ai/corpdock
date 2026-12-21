package api

import (
	"archive/zip"
	"bytes"
	"testing"
)

func buildMinimalXLSX(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	files := map[string]string{
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="大区汇总" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
		"xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t>大区</t></si>
  <si><t>销售额</t></si>
  <si><t>华东</t></si>
</sst>`,
		"xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>2</v></c>
      <c r="B2"><v>411000</v></c>
    </row>
  </sheetData>
</worksheet>`,
	}
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	return buf.Bytes()
}

func TestParseXLSXPreview(t *testing.T) {
	raw := buildMinimalXLSX(t)
	sheets, err := parseXLSXPreview(raw, 4, 50, 20)
	if err != nil {
		t.Fatalf("parseXLSXPreview failed: %v", err)
	}
	if len(sheets) != 1 {
		t.Fatalf("expected 1 sheet, got %d", len(sheets))
	}
	if sheets[0].Name != "大区汇总" {
		t.Fatalf("expected sheet name 大区汇总, got %s", sheets[0].Name)
	}
	if len(sheets[0].Rows) != 2 || sheets[0].Rows[0][0] != "大区" || sheets[0].Rows[1][0] != "华东" || sheets[0].Rows[1][1] != "411000" {
		t.Fatalf("unexpected rows: %#v", sheets[0].Rows)
	}
}

func TestParseXLSXPreviewUsesWorkbookRelationships(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	files := map[string]string{
		"xl/workbook.xml": `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>
			<sheet name="Finance" sheetId="7" r:id="rId2"/>
			<sheet name="Chart" sheetId="3" r:id="rId3"/>
			<sheet name="Sales" sheetId="1" r:id="rId1"/>
		</sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
			<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
			<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet7.xml"/>
			<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet3.xml"/>
		</Relationships>`,
		"xl/worksheets/sheet1.xml":  `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>sales</t></is></c></row></sheetData></worksheet>`,
		"xl/worksheets/sheet7.xml":  `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>finance</t></is></c></row></sheetData></worksheet>`,
		"xl/chartsheets/sheet3.xml": `<chartsheet/>`,
	}
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	sheets, err := parseXLSXPreview(buf.Bytes(), 8, 120, 40)
	if err != nil {
		t.Fatal(err)
	}
	if len(sheets) != 2 || sheets[0].Name != "Finance" || sheets[0].Rows[0][0] != "finance" ||
		sheets[1].Name != "Sales" || sheets[1].Rows[0][0] != "sales" {
		t.Fatalf("worksheet names must stay associated with their content: %+v", sheets)
	}
}

func TestParseXLSXPreviewPreservesSparseRows(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte(`<worksheet><sheetData>
		<row r="1"><c r="A1"><v>10</v></c></row>
		<row r="3"><c r="A3"><v>30</v></c></row>
		<row r="10"><c r="A10"><v>100</v></c></row>
	</sheetData></worksheet>`)); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	sheets, err := parseXLSXPreview(buf.Bytes(), 1, 5, 2)
	if err != nil {
		t.Fatal(err)
	}
	sheet := sheets[0]
	if sheet.TotalRows != 10 || !sheet.Truncated || len(sheet.Rows) != 5 ||
		sheet.Rows[0][0] != "10" || sheet.Rows[1][0] != "" || sheet.Rows[2][0] != "30" ||
		sheet.Rows[3][0] != "" || sheet.Rows[4][0] != "" {
		t.Fatalf("sparse row numbering lost: %+v", sheet)
	}
}

func TestParseXLSXPreviewRejectsUnreadableWorksheet(t *testing.T) {
	for _, body := range []string{
		`<worksheet><sheetData>`,
		`<different/>`,
		`<worksheet><sheetData><row><c t="s"><v>42</v></c></row></sheetData></worksheet>`,
	} {
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		w, err := zw.Create("xl/worksheets/sheet1.xml")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		if sheets, err := parseXLSXPreview(buf.Bytes(), 1, 5, 2); err == nil {
			t.Fatalf("expected unreadable sheet to return error, got %+v", sheets)
		}
	}
}
