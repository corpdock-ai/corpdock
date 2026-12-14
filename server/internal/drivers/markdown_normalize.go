package drivers

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path"
	"regexp"
	"strconv"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

const minEmbeddedDecorativeImageBytes = 1536

// FilterTinyDecorativeImages strips sub-1.5KB decorative spacer bars, bullet icons, or solid-color
// rectangles extracted from PDFs/DOCX before spending VLM tokens and polluting the Multimodal Gallery.
func FilterTinyDecorativeImages(images []core.ParsedImageAsset) []core.ParsedImageAsset {
	if len(images) == 0 {
		return images
	}
	out := make([]core.ParsedImageAsset, 0, len(images))
	for _, img := range images {
		if len(img.Data) > 0 && len(img.Data) < minEmbeddedDecorativeImageBytes {
			continue
		}
		out = append(out, img)
	}
	return out
}

var intrawordEscapedUnderscoreRe = regexp.MustCompile(`([A-Za-z0-9])\\_([A-Za-z0-9])`)

// UnescapeIntrawordMarkdownUnderscores restores snake_case technical identifiers that MarkItDown / DocReader
// escape as `\_` (e.g., `pg\_trgm` -> `pg_trgm`, `maintenance\_work\_mem` -> `maintenance_work_mem`),
// while leaving fenced code blocks and word-boundary emphasis escapes untouched.
// Restoring intra-word underscores is 100% GFM-safe and fixes literal keyword / kb_grep_chunks search.
func UnescapeIntrawordMarkdownUnderscores(md string) string {
	if !strings.Contains(md, `\_`) {
		return md
	}
	lines := strings.Split(md, "\n")
	inFence := false
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			inFence = !inFence
			continue
		}
		if inFence || !strings.Contains(line, `\_`) {
			continue
		}
		cur := line
		for {
			next := intrawordEscapedUnderscoreRe.ReplaceAllString(cur, "${1}_${2}")
			if next == cur {
				break
			}
			cur = next
		}
		lines[i] = cur
	}
	return strings.Join(lines, "\n")
}

// ParseXLSXToMarkdown extracts every non-empty worksheet from an OOXML .xlsx archive into structured
// GFM Markdown (`## 工作表：<SheetName>` + Markdown pipe table), preserving sheet boundaries, sparse
// column alignment, and header rows so ChunkerV2's table splitter and PC UI render tables cleanly.
func ParseXLSXToMarkdown(data []byte) (string, bool) {
	if len(data) < 4 || !bytes.HasPrefix(data, []byte("PK")) {
		return "", false
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", false
	}
	files := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		files[strings.TrimPrefix(path.Clean(f.Name), "/")] = f
	}

	readEntry := func(name string) ([]byte, bool) {
		f, ok := files[strings.TrimPrefix(path.Clean(name), "/")]
		if !ok {
			return nil, false
		}
		rc, err := f.Open()
		if err != nil {
			return nil, false
		}
		defer rc.Close()
		// Bound decompressed XML read to 32MB per entry to prevent zip bombs
		b, err := io.ReadAll(io.LimitReader(rc, 32<<20))
		if err != nil {
			return nil, false
		}
		return b, true
	}

	// 1. Parse sharedStrings.xml (optional — some spreadsheets use inlineStr only)
	var sharedStrings []string
	if ssBytes, ok := readEntry("xl/sharedStrings.xml"); ok {
		sharedStrings = parseXLSXSharedStrings(ssBytes)
	}

	// 2. Map relationship IDs -> worksheet paths from xl/_rels/workbook.xml.rels
	relTargets := map[string]string{}
	if relBytes, ok := readEntry("xl/_rels/workbook.xml.rels"); ok {
		var rels struct {
			Relationships []struct {
				ID     string `xml:"Id,attr"`
				Target string `xml:"Target,attr"`
			} `xml:"Relationship"`
		}
		if xml.Unmarshal(relBytes, &rels) == nil {
			for _, rel := range rels.Relationships {
				tgt := strings.TrimPrefix(rel.Target, "/")
				if !strings.HasPrefix(tgt, "xl/") {
					tgt = path.Clean("xl/" + tgt)
				}
				relTargets[rel.ID] = tgt
			}
		}
	}

	// 3. Parse ordered sheet list from xl/workbook.xml
	type sheetSpec struct {
		Name string
		Path string
	}
	var sheets []sheetSpec
	if wbBytes, ok := readEntry("xl/workbook.xml"); ok {
		var wb struct {
			Sheets []struct {
				Name  string `xml:"name,attr"`
				RelID string `xml:"id,attr"`
			} `xml:"sheets>sheet"`
		}
		if xml.Unmarshal(wbBytes, &wb) == nil {
			for idx, s := range wb.Sheets {
				p := relTargets[s.RelID]
				if p == "" {
					p = fmt.Sprintf("xl/worksheets/sheet%d.xml", idx+1)
				}
				sheets = append(sheets, sheetSpec{Name: strings.TrimSpace(s.Name), Path: p})
			}
		}
	}
	if len(sheets) == 0 {
		return "", false
	}

	// 4. Render each non-empty sheet as `## 工作表：<name>` + GFM pipe table
	var sections []string
	for _, s := range sheets {
		wsBytes, ok := readEntry(s.Path)
		if !ok {
			continue
		}
		grid := parseXLSXWorksheetGrid(wsBytes, sharedStrings)
		if len(grid) == 0 {
			continue
		}
		title := s.Name
		if title == "" {
			title = path.Base(s.Path)
		}
		var sb strings.Builder
		fmt.Fprintf(&sb, "## 工作表：%s\n\n", title)
		sb.WriteString(renderGridAsMarkdownTable(grid))
		sections = append(sections, sb.String())
	}
	if len(sections) == 0 {
		return "", false
	}
	return strings.Join(sections, "\n\n"), true
}

func parseXLSXSharedStrings(data []byte) []string {
	var sst struct {
		Items []struct {
			Text string `xml:"t"`
			Runs []struct {
				Text string `xml:"t"`
			} `xml:"r"`
		} `xml:"si"`
	}
	if xml.Unmarshal(data, &sst) != nil {
		return nil
	}
	out := make([]string, len(sst.Items))
	for i, si := range sst.Items {
		if len(si.Runs) > 0 {
			var b strings.Builder
			for _, r := range si.Runs {
				b.WriteString(r.Text)
			}
			out[i] = b.String()
		} else {
			out[i] = si.Text
		}
	}
	return out
}

func parseXLSXWorksheetGrid(data []byte, sharedStrings []string) [][]string {
	var ws struct {
		Rows []struct {
			Cells []struct {
				Ref    string `xml:"r,attr"`
				Type   string `xml:"t,attr"`
				Val    string `xml:"v"`
				Inline struct {
					Text string `xml:"t"`
					Runs []struct {
						Text string `xml:"t"`
					} `xml:"r"`
				} `xml:"is"`
			} `xml:"c"`
		} `xml:"sheetData>row"`
	}
	if xml.Unmarshal(data, &ws) != nil {
		return nil
	}

	rawRows := make([][]string, 0, len(ws.Rows))
	maxCols := 0
	for _, row := range ws.Rows {
		if len(row.Cells) == 0 {
			continue
		}
		var vals []string
		nextCol := 0
		for _, cell := range row.Cells {
			colIdx := nextCol
			if cIdx, ok := xlsxCellColIndex(cell.Ref); ok {
				colIdx = cIdx
			}
			nextCol = colIdx + 1
			for len(vals) <= colIdx {
				vals = append(vals, "")
			}
			var v string
			switch cell.Type {
			case "s":
				if idx, err := strconv.Atoi(strings.TrimSpace(cell.Val)); err == nil && idx >= 0 && idx < len(sharedStrings) {
					v = sharedStrings[idx]
				}
			case "inlineStr":
				if len(cell.Inline.Runs) > 0 {
					var b strings.Builder
					for _, r := range cell.Inline.Runs {
						b.WriteString(r.Text)
					}
					v = b.String()
				} else {
					v = cell.Inline.Text
				}
			case "b":
				if strings.TrimSpace(cell.Val) == "1" {
					v = "TRUE"
				} else {
					v = "FALSE"
				}
			default:
				v = cell.Val
			}
			vals[colIdx] = sanitizeMDTableCell(v)
		}
		// Trim trailing empty cells in this row
		lastNonEmpty := -1
		for i := len(vals) - 1; i >= 0; i-- {
			if vals[i] != "" {
				lastNonEmpty = i
				break
			}
		}
		if lastNonEmpty < 0 {
			continue
		}
		vals = vals[:lastNonEmpty+1]
		if len(vals) > maxCols {
			maxCols = len(vals)
		}
		rawRows = append(rawRows, vals)
	}
	if len(rawRows) == 0 || maxCols == 0 {
		return nil
	}
	// Normalize every row to maxCols
	for i := range rawRows {
		for len(rawRows[i]) < maxCols {
			rawRows[i] = append(rawRows[i], "")
		}
	}
	return rawRows
}

func xlsxCellColIndex(ref string) (int, bool) {
	if ref == "" {
		return 0, false
	}
	col := 0
	found := false
	for i := 0; i < len(ref); i++ {
		ch := ref[i]
		if ch >= 'A' && ch <= 'Z' {
			col = col*26 + int(ch-'A'+1)
			found = true
		} else if ch >= 'a' && ch <= 'z' {
			col = col*26 + int(ch-'a'+1)
			found = true
		} else {
			break
		}
	}
	if !found || col <= 0 {
		return 0, false
	}
	return col - 1, true
}

func sanitizeMDTableCell(s string) string {
	s = strings.ReplaceAll(s, "\r\n", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "|", `\|`)
	return strings.TrimSpace(s)
}

func renderGridAsMarkdownTable(grid [][]string) string {
	if len(grid) == 0 {
		return ""
	}
	cols := len(grid[0])
	var sb strings.Builder
	writeRow := func(cells []string) {
		sb.WriteString("|")
		for _, c := range cells {
			sb.WriteString(" ")
			sb.WriteString(c)
			sb.WriteString(" |")
		}
		sb.WriteString("\n")
	}
	writeRow(grid[0])
	sep := make([]string, cols)
	for i := range sep {
		sep[i] = "---"
	}
	writeRow(sep)
	for _, row := range grid[1:] {
		writeRow(row)
	}
	return strings.TrimRight(sb.String(), "\n")
}
