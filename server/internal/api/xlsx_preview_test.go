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
