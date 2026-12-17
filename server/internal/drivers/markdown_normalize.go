package drivers

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/xuri/excelize/v2"
	"golang.org/x/net/html"
	"golang.org/x/text/encoding/simplifiedchinese"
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

var (
	pdfControlCharRe = regexp.MustCompile(`[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\x{FFFD}]+`)
	pdfTOCDotsRe     = regexp.MustCompile(`(?:\.\s*){5,}|…{3,}`)
	htmlTableBlockRe = regexp.MustCompile(`(?is)<table\b[^>]*>.*?</table>`)
)

// ConvertHTMLTablesToMarkdown converts raw HTML <table>...</table> blocks (frequently emitted by
// MinerU Cloud VLM and PaddleOCR-VL for merged-cell academic/financial tables) into clean GFM Markdown tables,
// properly expanding rowspan and colspan so downstream table-preserving chunkers, embeddings, and UI renderers
// never slice mid-tag or display raw HTML.
func ConvertHTMLTablesToMarkdown(md string) string {
	if !strings.Contains(strings.ToLower(md), "<table") {
		return md
	}
	// Split by fenced code blocks so we never mutate HTML examples inside ```html ... ```
	lines := strings.Split(md, "\n")
	var segments []struct {
		text    string
		isFence bool
	}
	var cur []string
	inFence := false
	flush := func(fenced bool) {
		if len(cur) > 0 {
			segments = append(segments, struct {
				text    string
				isFence bool
			}{strings.Join(cur, "\n"), fenced})
			cur = nil
		}
	}
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~") {
			if !inFence {
				flush(false)
				inFence = true
				cur = append(cur, line)
			} else {
				cur = append(cur, line)
				flush(true)
				inFence = false
			}
			continue
		}
		cur = append(cur, line)
	}
	flush(inFence)

	var out []string
	for _, seg := range segments {
		if seg.isFence || !strings.Contains(strings.ToLower(seg.text), "<table") {
			out = append(out, seg.text)
			continue
		}
		replaced := htmlTableBlockRe.ReplaceAllStringFunc(seg.text, func(tblHTML string) string {
			gfm, ok := renderHTMLTableAsGFM(tblHTML)
			if !ok {
				return tblHTML
			}
			return "\n\n" + gfm + "\n\n"
		})
		out = append(out, replaced)
	}
	return strings.Join(out, "\n")
}

func renderHTMLTableAsGFM(tblHTML string) (string, bool) {
	doc, err := html.Parse(strings.NewReader(tblHTML))
	if err != nil {
		return "", false
	}
	var trNodes []*html.Node
	var collectRows func(*html.Node)
	collectRows = func(n *html.Node) {
		if n.Type == html.ElementNode && strings.EqualFold(n.Data, "tr") {
			trNodes = append(trNodes, n)
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			collectRows(c)
		}
	}
	collectRows(doc)
	if len(trNodes) == 0 {
		return "", false
	}

	// Expand rowspan & colspan into a dense 2D grid
	grid := make([][]string, len(trNodes))
	occupied := make([][]bool, len(trNodes))
	maxCols := 0

	ensureCols := func(rowIdx, cols int) {
		for len(grid[rowIdx]) < cols {
			grid[rowIdx] = append(grid[rowIdx], "")
			occupied[rowIdx] = append(occupied[rowIdx], false)
		}
		if cols > maxCols {
			maxCols = cols
		}
	}

	parseSpanAttr := func(n *html.Node, name string) int {
		for _, a := range n.Attr {
			if strings.EqualFold(a.Key, name) {
				v := 0
				for _, ch := range strings.TrimSpace(a.Val) {
					if ch >= '0' && ch <= '9' {
						v = v*10 + int(ch-'0')
					} else {
						break
					}
				}
				if v >= 1 && v <= 40 {
					return v
				}
			}
		}
		return 1
	}

	var extractText func(*html.Node, *strings.Builder)
	extractText = func(n *html.Node, sb *strings.Builder) {
		if n.Type == html.TextNode {
			sb.WriteString(n.Data)
			return
		}
		if n.Type == html.ElementNode && strings.EqualFold(n.Data, "br") {
			sb.WriteByte(' ')
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			extractText(c, sb)
		}
	}

	for rIdx, tr := range trNodes {
		col := 0
		for c := tr.FirstChild; c != nil; c = c.NextSibling {
			if c.Type != html.ElementNode || (!strings.EqualFold(c.Data, "td") && !strings.EqualFold(c.Data, "th")) {
				continue
			}
			for {
				ensureCols(rIdx, col+1)
				if !occupied[rIdx][col] {
					break
				}
				col++
			}
			rs := parseSpanAttr(c, "rowspan")
			cs := parseSpanAttr(c, "colspan")
			var sb strings.Builder
			extractText(c, &sb)
			val := sanitizeMDTableCell(sb.String())

			for dr := 0; dr < rs && rIdx+dr < len(trNodes); dr++ {
				ensureCols(rIdx+dr, col+cs)
				for dc := 0; dc < cs; dc++ {
					occupied[rIdx+dr][col+dc] = true
					// Propagate cell label across spanned slots so every row/column stays self-explanatory
					if dr == 0 || rIdx == 0 || cs == 1 {
						grid[rIdx+dr][col+dc] = val
					}
				}
			}
			col += cs
		}
	}

	if maxCols == 0 {
		return "", false
	}
	for i := range grid {
		for len(grid[i]) < maxCols {
			grid[i] = append(grid[i], "")
		}
	}

	// Build clean GFM Markdown table
	var b strings.Builder
	b.WriteString("| ")
	b.WriteString(strings.Join(grid[0], " | "))
	b.WriteString(" |\n| ")
	seps := make([]string, maxCols)
	for i := range seps {
		seps[i] = "---"
	}
	b.WriteString(strings.Join(seps, " | "))
	b.WriteString(" |")
	for i := 1; i < len(grid); i++ {
		allEmpty := true
		for _, cell := range grid[i] {
			if cell != "" {
				allEmpty = false
				break
			}
		}
		if allEmpty {
			continue
		}
		b.WriteString("\n| ")
		b.WriteString(strings.Join(grid[i], " | "))
		b.WriteString(" |")
	}
	return b.String(), true
}

// SanitizeExtractedPDFMarkdown cleans common PDF parser artifacts without harming formulas, tables, or code:
//  1. Strips non-printable ASCII control bytes (\x01-\x1f, \x7f, \uFFFD) leaked from LaTeX math fonts.
//  2. Collapses Table-of-Contents dot leaders (". . . . . 48") so TOC spam does not pollute embeddings/BM25.
//  3. Deduplicates boilerplate running page headers/footers repeated >= 6 times across long multi-page PDFs.
func SanitizeExtractedPDFMarkdown(md string) string {
	if md == "" {
		return md
	}
	cleaned := pdfControlCharRe.ReplaceAllString(md, " ")
	lines := strings.Split(strings.ReplaceAll(cleaned, "\r\n", "\n"), "\n")

	// Count candidate short boilerplate lines outside code/math fences and Markdown tables
	lineFreq := make(map[string]int)
	if len(lines) >= 80 {
		inFence := false
		inMath := false
		for _, line := range lines {
			t := strings.TrimSpace(line)
			if strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~") {
				inFence = !inFence
				continue
			}
			if strings.HasPrefix(t, "$$") {
				if t == "$$" || !strings.HasSuffix(t[2:], "$$") {
					inMath = !inMath
				}
				continue
			}
			if inFence || inMath || t == "" || strings.HasPrefix(t, "#") || strings.HasPrefix(t, "|") || strings.HasPrefix(t, "![") {
				continue
			}
			rc := len([]rune(t))
			if rc >= 8 && rc <= 100 {
				lineFreq[t]++
			}
		}
	}

	seenBoilerplate := make(map[string]bool)
	out := make([]string, 0, len(lines))
	inFence := false
	inMath := false
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~") {
			inFence = !inFence
			out = append(out, line)
			continue
		}
		if strings.HasPrefix(t, "$$") {
			if t == "$$" || !strings.HasSuffix(t[2:], "$$") {
				inMath = !inMath
			}
			out = append(out, line)
			continue
		}
		if inFence || inMath {
			out = append(out, line)
			continue
		}
		if lineFreq[t] >= 6 {
			if seenBoilerplate[t] {
				continue
			}
			seenBoilerplate[t] = true
		}
		if strings.Contains(line, ". . .") || strings.Contains(line, ".....") || strings.Contains(line, "………") {
			line = pdfTOCDotsRe.ReplaceAllString(line, " — ")
		}
		out = append(out, line)
	}
	return strings.Join(out, "\n")
}

// ParseXLSXToMarkdown parses multi-sheet .xlsx workbooks via the battle-tested github.com/xuri/excelize/v2
// library, preserving Excel date/currency/percentage formatting, cached formula values, merged header &
// category cells, and clean per-sheet GFM Markdown tables (`## 工作表：<SheetName>`).
func ParseXLSXToMarkdown(data []byte) (string, bool) {
	if len(data) < 4 || !bytes.HasPrefix(data, []byte("PK")) {
		return "", false
	}
	f, err := excelize.OpenReader(bytes.NewReader(data))
	if err != nil {
		return "", false
	}
	defer func() { _ = f.Close() }()

	sheetNames := f.GetSheetList()
	if len(sheetNames) == 0 {
		return "", false
	}

	var sections []string
	for _, sheet := range sheetNames {
		rows, err := f.GetRows(sheet)
		if err != nil || len(rows) == 0 {
			continue
		}

		// Normalize grid dimensions and propagate merged cell values so RAG chunks never lose
		// merged header labels or vertically merged category names.
		maxCols := 0
		for _, r := range rows {
			if len(r) > maxCols {
				maxCols = len(r)
			}
		}
		if maxCols == 0 {
			continue
		}
		grid := make([][]string, len(rows))
		for ri, r := range rows {
			rowCopy := make([]string, maxCols)
			for ci := 0; ci < len(r); ci++ {
				rowCopy[ci] = sanitizeMDTableCell(r[ci])
			}
			grid[ri] = rowCopy
		}

		if merges, mErr := f.GetMergeCells(sheet); mErr == nil {
			for _, mc := range merges {
				val := sanitizeMDTableCell(mc.GetCellValue())
				if val == "" {
					continue
				}
				c1, r1, e1 := excelize.CellNameToCoordinates(mc.GetStartAxis())
				c2, r2, e2 := excelize.CellNameToCoordinates(mc.GetEndAxis())
				if e1 != nil || e2 != nil {
					continue
				}
				// Guard against huge formatting-only merges spanning hundreds of empty rows
				if (r2-r1) > 40 || (c2-c1) > 20 {
					continue
				}
				for r := r1 - 1; r <= r2-1 && r < len(grid); r++ {
					if r < 0 {
						continue
					}
					for c := c1 - 1; c <= c2-1 && c < maxCols; c++ {
						if c >= 0 && grid[r][c] == "" {
							grid[r][c] = val
						}
					}
				}
			}
		}

		// Filter out completely empty rows and trim trailing all-empty columns
		var cleanRows [][]string
		effCols := 0
		for _, r := range grid {
			lastNonEmpty := -1
			for ci := len(r) - 1; ci >= 0; ci-- {
				if r[ci] != "" {
					lastNonEmpty = ci
					break
				}
			}
			if lastNonEmpty < 0 {
				continue
			}
			if lastNonEmpty+1 > effCols {
				effCols = lastNonEmpty + 1
			}
			cleanRows = append(cleanRows, r)
		}
		if len(cleanRows) == 0 || effCols == 0 {
			continue
		}
		for i := range cleanRows {
			cleanRows[i] = cleanRows[i][:effCols]
		}

		title := strings.TrimSpace(sheet)
		if title == "" {
			title = "Sheet"
		}
		var sb strings.Builder
		fmt.Fprintf(&sb, "## 工作表：%s\n\n", title)
		sb.WriteString(renderGridAsMarkdownTable(cleanRows))
		sections = append(sections, sb.String())
	}
	if len(sections) == 0 {
		return "", false
	}
	return strings.Join(sections, "\n\n"), true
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

// ParseXMindToMarkdown converts XMind mind maps (.xmind, both modern Zen/2020+ content.json
// and legacy XMind 8 content.xml) into clean hierarchical Markdown outlines for RAG chunking.
func ParseXMindToMarkdown(data []byte) (string, bool) {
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
		f, ok := files[name]
		if !ok {
			return nil, false
		}
		rc, err := f.Open()
		if err != nil {
			return nil, false
		}
		defer rc.Close()
		b, err := io.ReadAll(io.LimitReader(rc, 16<<20))
		if err != nil {
			return nil, false
		}
		return b, true
	}

	// 1. Modern XMind Zen / 2020+ (content.json)
	if jb, ok := readEntry("content.json"); ok {
		type xmindTopic struct {
			Title string `json:"title"`
			Notes struct {
				Plain struct {
					Content string `json:"content"`
				} `json:"plain"`
			} `json:"notes"`
			Children struct {
				Attached []json.RawMessage `json:"attached"`
				Detached []json.RawMessage `json:"detached"`
			} `json:"children"`
		}
		type xmindSheet struct {
			Title     string          `json:"title"`
			RootTopic json.RawMessage `json:"rootTopic"`
		}
		var sheets []xmindSheet
		if json.Unmarshal(jb, &sheets) == nil && len(sheets) > 0 {
			var sb strings.Builder
			var renderTopic func(raw json.RawMessage, depth int)
			renderTopic = func(raw json.RawMessage, depth int) {
				if depth > 12 {
					return
				}
				var t xmindTopic
				if json.Unmarshal(raw, &t) != nil {
					return
				}
				title := strings.TrimSpace(strings.ReplaceAll(t.Title, "\n", " "))
				if title != "" {
					switch depth {
					case 0:
						fmt.Fprintf(&sb, "# %s\n\n", title)
					case 1:
						fmt.Fprintf(&sb, "## %s\n\n", title)
					case 2:
						fmt.Fprintf(&sb, "### %s\n\n", title)
					default:
						indent := strings.Repeat("  ", depth-3)
						fmt.Fprintf(&sb, "%s- %s\n", indent, title)
					}
				}
				if note := strings.TrimSpace(t.Notes.Plain.Content); note != "" {
					fmt.Fprintf(&sb, "> 备注：%s\n\n", strings.ReplaceAll(note, "\n", " "))
				}
				for _, ch := range t.Children.Attached {
					renderTopic(ch, depth+1)
				}
				for _, ch := range t.Children.Detached {
					renderTopic(ch, depth+1)
				}
				if depth <= 2 {
					sb.WriteString("\n")
				}
			}
			for i, sh := range sheets {
				if i > 0 {
					sb.WriteString("\n")
				}
				if st := strings.TrimSpace(sh.Title); st != "" && len(sheets) > 1 {
					fmt.Fprintf(&sb, "<!-- 画布：%s -->\n", st)
				}
				renderTopic(sh.RootTopic, 0)
			}
			out := strings.TrimSpace(sb.String())
			if out != "" {
				return out, true
			}
		}
	}

	// 2. Legacy XMind 8 (content.xml)
	if xb, ok := readEntry("content.xml"); ok {
		type xmlTopic struct {
			Title    string `xml:"title"`
			Notes    string `xml:"notes>plain"`
			Children []struct {
				Topics []xmlTopic `xml:"topic"`
			} `xml:"children>topics"`
		}
		var doc struct {
			Sheets []struct {
				Title string   `xml:"title"`
				Topic xmlTopic `xml:"topic"`
			} `xml:"sheet"`
		}
		if xml.Unmarshal(xb, &doc) == nil && len(doc.Sheets) > 0 {
			var sb strings.Builder
			var walk func(t xmlTopic, depth int)
			walk = func(t xmlTopic, depth int) {
				if depth > 12 {
					return
				}
				title := strings.TrimSpace(strings.ReplaceAll(t.Title, "\n", " "))
				if title != "" {
					switch depth {
					case 0:
						fmt.Fprintf(&sb, "# %s\n\n", title)
					case 1:
						fmt.Fprintf(&sb, "## %s\n\n", title)
					case 2:
						fmt.Fprintf(&sb, "### %s\n\n", title)
					default:
						fmt.Fprintf(&sb, "%s- %s\n", strings.Repeat("  ", depth-3), title)
					}
				}
				if note := strings.TrimSpace(t.Notes); note != "" {
					fmt.Fprintf(&sb, "> 备注：%s\n\n", strings.ReplaceAll(note, "\n", " "))
				}
				for _, grp := range t.Children {
					for _, ch := range grp.Topics {
						walk(ch, depth+1)
					}
				}
			}
			for _, sh := range doc.Sheets {
				walk(sh.Topic, 0)
				sb.WriteString("\n")
			}
			out := strings.TrimSpace(sb.String())
			if out != "" {
				return out, true
			}
		}
	}
	return "", false
}

// ParseCSVToMarkdown converts UTF-8/GBK CSV/TSV files into a structured GFM Markdown table
// using Go stdlib encoding/csv so ChunkerV2 automatically preserves column headers across chunks
// and the PC Document Preview Drawer renders crisp tables instead of raw comma-separated lines.
func ParseCSVToMarkdown(data []byte) (string, bool) {
	decoded := strings.TrimPrefix(DecodeTextBytesToUTF8(data), "\uFEFF")
	decoded = strings.TrimSpace(strings.ReplaceAll(decoded, "\r\n", "\n"))
	if decoded == "" {
		return "", false
	}
	firstLine := decoded
	if idx := strings.IndexByte(decoded, '\n'); idx > 0 {
		firstLine = decoded[:idx]
	}
	comma := ','
	if strings.Count(firstLine, "\t") > strings.Count(firstLine, ",") && strings.Count(firstLine, "\t") >= strings.Count(firstLine, ";") {
		comma = '\t'
	} else if strings.Count(firstLine, ";") > strings.Count(firstLine, ",") && strings.Count(firstLine, ",") == 0 {
		comma = ';'
	}
	r := csv.NewReader(strings.NewReader(decoded))
	r.Comma = comma
	r.LazyQuotes = true
	r.FieldsPerRecord = -1
	r.TrimLeadingSpace = true

	const maxCSVRows = 2000
	var rows [][]string
	maxCols := 0
	for len(rows) < maxCSVRows {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			continue
		}
		nonEmpty := false
		for i := range rec {
			rec[i] = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(rec[i], "|", "\\|"), "\n", " "))
			if rec[i] != "" {
				nonEmpty = true
			}
		}
		if !nonEmpty {
			continue
		}
		if len(rec) > maxCols {
			maxCols = len(rec)
		}
		rows = append(rows, rec)
	}
	if len(rows) == 0 || maxCols < 2 {
		return "", false
	}
	if maxCols > 32 {
		maxCols = 32
	}
	padRow := func(rec []string) []string {
		out := make([]string, maxCols)
		for i := 0; i < maxCols; i++ {
			if i < len(rec) {
				out[i] = rec[i]
			}
		}
		return out
	}
	var sb strings.Builder
	hdr := padRow(rows[0])
	sb.WriteString("| " + strings.Join(hdr, " | ") + " |\n")
	seps := make([]string, maxCols)
	for i := range seps {
		seps[i] = "---"
	}
	sb.WriteString("| " + strings.Join(seps, " | ") + " |\n")
	for _, rec := range rows[1:] {
		sb.WriteString("| " + strings.Join(padRow(rec), " | ") + " |\n")
	}
	return strings.TrimSpace(sb.String()), true
}

// ParseEPUBToMarkdown extracts an EPUB e-book (.epub) in OPF spine reading order into clean
// structured Markdown using stdlib archive/zip + encoding/xml + html-to-markdown/v2.
func ParseEPUBToMarkdown(data []byte) (string, bool) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", false
	}
	fileByName := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		fileByName[path.Clean(strings.TrimPrefix(f.Name, "/"))] = f
	}
	readZipEntry := func(p string) ([]byte, bool) {
		f := fileByName[path.Clean(strings.TrimPrefix(p, "/"))]
		if f == nil {
			return nil, false
		}
		rc, err := f.Open()
		if err != nil {
			return nil, false
		}
		defer rc.Close()
		b, err := io.ReadAll(io.LimitReader(rc, 8<<20))
		if err != nil {
			return nil, false
		}
		return b, true
	}

	var bookTitle string
	var chapterPaths []string

	// 1. Follow META-INF/container.xml -> OPF manifest + spine order
	if contBytes, ok := readZipEntry("META-INF/container.xml"); ok {
		var cont struct {
			Rootfiles []struct {
				FullPath string `xml:"full-path,attr"`
			} `xml:"rootfiles>rootfile"`
		}
		if xml.Unmarshal(contBytes, &cont) == nil && len(cont.Rootfiles) > 0 {
			opfPath := path.Clean(cont.Rootfiles[0].FullPath)
			opfDir := path.Dir(opfPath)
			if opfBytes, ok := readZipEntry(opfPath); ok {
				var opf struct {
					Metadata struct {
						Title string `xml:"title"`
					} `xml:"metadata"`
					Manifest struct {
						Items []struct {
							ID        string `xml:"id,attr"`
							Href      string `xml:"href,attr"`
							MediaType string `xml:"media-type,attr"`
						} `xml:"item"`
					} `xml:"manifest"`
					Spine struct {
						Itemrefs []struct {
							IDRef string `xml:"idref,attr"`
						} `xml:"itemref"`
					} `xml:"spine"`
				}
				if xml.Unmarshal(opfBytes, &opf) == nil {
					bookTitle = strings.TrimSpace(opf.Metadata.Title)
					hrefByID := make(map[string]string, len(opf.Manifest.Items))
					for _, it := range opf.Manifest.Items {
						if it.ID != "" && it.Href != "" {
							full := it.Href
							if opfDir != "." && opfDir != "" {
								full = path.Join(opfDir, it.Href)
							}
							hrefByID[it.ID] = path.Clean(full)
						}
					}
					for _, ref := range opf.Spine.Itemrefs {
						if hp, ok := hrefByID[ref.IDRef]; ok {
							chapterPaths = append(chapterPaths, hp)
						}
					}
				}
			}
		}
	}

	// 2. Fallback: sorted XHTML/HTML files if container/OPF is missing
	if len(chapterPaths) == 0 {
		for name := range fileByName {
			low := strings.ToLower(name)
			if strings.HasSuffix(low, ".xhtml") || strings.HasSuffix(low, ".html") || strings.HasSuffix(low, ".htm") {
				chapterPaths = append(chapterPaths, name)
			}
		}
		sort.Strings(chapterPaths)
	}
	if len(chapterPaths) == 0 {
		return "", false
	}

	var sb strings.Builder
	if bookTitle != "" {
		fmt.Fprintf(&sb, "# %s\n\n", bookTitle)
	}
	const maxChapters = 200
	rendered := 0
	for _, cp := range chapterPaths {
		if rendered >= maxChapters {
			break
		}
		raw, ok := readZipEntry(cp)
		if !ok || len(raw) == 0 {
			continue
		}
		_, chMD := CleanHTMLToMarkdown(DecodeTextBytesToUTF8(raw))
		chMD = strings.TrimSpace(chMD)
		if chMD == "" {
			continue
		}
		if rendered > 0 {
			sb.WriteString("\n\n")
		}
		sb.WriteString(chMD)
		rendered++
	}
	out := strings.TrimSpace(sb.String())
	if out == "" {
		return "", false
	}
	return out, true
}

func decodeMIMEWordHeader(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	dec := &mime.WordDecoder{
		CharsetReader: func(charset string, input io.Reader) (io.Reader, error) {
			cs := strings.ToLower(strings.TrimSpace(charset))
			switch cs {
			case "gbk", "gb2312", "gb18030", "cp936":
				return simplifiedchinese.GB18030.NewDecoder().Reader(input), nil
			default:
				return input, nil
			}
		},
	}
	if decoded, err := dec.DecodeHeader(raw); err == nil && strings.TrimSpace(decoded) != "" {
		return strings.TrimSpace(decoded)
	}
	return raw
}

func decodeMIMETransferBody(r io.Reader, transferEnc string) []byte {
	switch strings.ToLower(strings.TrimSpace(transferEnc)) {
	case "quoted-printable":
		b, err := io.ReadAll(io.LimitReader(quotedprintable.NewReader(r), 12<<20))
		if err == nil {
			return b
		}
	case "base64":
		b, err := io.ReadAll(io.LimitReader(base64.NewDecoder(base64.StdEncoding, r), 12<<20))
		if err == nil {
			return b
		}
	}
	b, _ := io.ReadAll(io.LimitReader(r, 12<<20))
	return b
}

func extractMIMEHTMLAndText(ct string, body io.Reader, transferEnc string, depth int) (htmlPart string, textPart string) {
	if depth > 6 {
		return "", ""
	}
	mediaType, params, err := mime.ParseMediaType(ct)
	if err != nil {
		raw := decodeMIMETransferBody(body, transferEnc)
		s := strings.TrimSpace(DecodeTextBytesToUTF8(raw))
		if strings.Contains(strings.ToLower(s[:min(512, len(s))]), "<html") || strings.Contains(strings.ToLower(s[:min(512, len(s))]), "<body") {
			return s, ""
		}
		return "", s
	}
	mediaType = strings.ToLower(mediaType)
	if strings.HasPrefix(mediaType, "multipart/") {
		boundary := params["boundary"]
		if boundary == "" {
			return "", ""
		}
		mr := multipart.NewReader(body, boundary)
		for {
			p, pErr := mr.NextPart()
			if pErr != nil {
				break
			}
			pCT := p.Header.Get("Content-Type")
			pTE := p.Header.Get("Content-Transfer-Encoding")
			h, t := extractMIMEHTMLAndText(pCT, p, pTE, depth+1)
			_ = p.Close()
			if htmlPart == "" && h != "" {
				htmlPart = h
			}
			if textPart == "" && t != "" {
				textPart = t
			}
		}
		return htmlPart, textPart
	}
	if mediaType == "text/html" {
		raw := decodeMIMETransferBody(body, transferEnc)
		return strings.TrimSpace(DecodeTextBytesToUTF8(raw)), ""
	}
	if mediaType == "text/plain" {
		raw := decodeMIMETransferBody(body, transferEnc)
		return "", strings.TrimSpace(DecodeTextBytesToUTF8(raw))
	}
	return "", ""
}

// ParseMHTMLToMarkdown extracts Chrome/Edge saved .mhtml/.mht web archives (RFC 2557 MIME HTML)
// into structured Markdown using Go stdlib net/mail + mime/multipart + html-to-markdown/v2.
func ParseMHTMLToMarkdown(data []byte) (string, bool) {
	msg, err := mail.ReadMessage(bytes.NewReader(data))
	if err != nil {
		return "", false
	}
	subject := decodeMIMEWordHeader(msg.Header.Get("Subject"))
	srcURL := strings.TrimSpace(msg.Header.Get("Snapshot-Content-Location"))
	ct := msg.Header.Get("Content-Type")
	te := msg.Header.Get("Content-Transfer-Encoding")
	htmlPart, textPart := extractMIMEHTMLAndText(ct, msg.Body, te, 0)

	var md string
	if htmlPart != "" {
		var hTitle string
		if srcURL != "" {
			hTitle, md = CleanWebPageToMarkdown(htmlPart, srcURL)
		} else {
			hTitle, md = CleanHTMLToMarkdown(htmlPart)
		}
		if subject == "" {
			subject = hTitle
		}
	} else if textPart != "" {
		md = textPart
	}
	md = strings.TrimSpace(md)
	if md == "" {
		return "", false
	}
	var sb strings.Builder
	if subject != "" && !strings.HasPrefix(md, "# ") {
		fmt.Fprintf(&sb, "# %s\n\n", subject)
	}
	if srcURL != "" {
		fmt.Fprintf(&sb, "> 网页归档来源：%s\n\n", srcURL)
	}
	sb.WriteString(md)
	return strings.TrimSpace(sb.String()), true
}

// ParseEMLToMarkdown extracts standard RFC 5322 .eml email messages (Outlook/Foxmail/Apple Mail)
// with RFC 2047 UTF-8/GBK header decoding and HTML-to-Markdown body conversion.
func ParseEMLToMarkdown(data []byte) (string, bool) {
	msg, err := mail.ReadMessage(bytes.NewReader(data))
	if err != nil {
		return "", false
	}
	subject := decodeMIMEWordHeader(msg.Header.Get("Subject"))
	from := decodeMIMEWordHeader(msg.Header.Get("From"))
	to := decodeMIMEWordHeader(msg.Header.Get("To"))
	dateHdr := strings.TrimSpace(msg.Header.Get("Date"))
	ct := msg.Header.Get("Content-Type")
	if ct == "" {
		ct = "text/plain; charset=utf-8"
	}
	te := msg.Header.Get("Content-Transfer-Encoding")
	htmlPart, textPart := extractMIMEHTMLAndText(ct, msg.Body, te, 0)

	var bodyMD string
	if htmlPart != "" {
		_, bodyMD = CleanHTMLToMarkdown(htmlPart)
	} else {
		bodyMD = textPart
	}
	bodyMD = strings.TrimSpace(bodyMD)
	if bodyMD == "" && subject == "" {
		return "", false
	}
	var sb strings.Builder
	if subject != "" {
		fmt.Fprintf(&sb, "# %s\n\n", subject)
	} else {
		sb.WriteString("# 邮件正文\n\n")
	}
	if from != "" {
		fmt.Fprintf(&sb, "- **发件人**：%s\n", from)
	}
	if to != "" {
		fmt.Fprintf(&sb, "- **收件人**：%s\n", to)
	}
	if dateHdr != "" {
		fmt.Fprintf(&sb, "- **时间**：%s\n", dateHdr)
	}
	sb.WriteString("\n")
	sb.WriteString(bodyMD)
	return strings.TrimSpace(sb.String()), true
}

// ParsePPTXToMarkdown extracts slide text and speaker notes directly from OOXML .pptx ZIP archives
// in numeric slide order. Used as a resilient fallback when python-pptx/MarkItDown rejects
// non-standard WPS/Keynote/minimal .pptx packages.
func ParsePPTXToMarkdown(data []byte) (string, bool) {
	if len(data) < 4 || !bytes.HasPrefix(data, []byte("PK")) {
		return "", false
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", false
	}
	type numberedEntry struct {
		num  int
		file *zip.File
	}
	var slides []numberedEntry
	notesByNum := make(map[int]*zip.File)
	for _, f := range zr.File {
		clean := strings.TrimPrefix(path.Clean(f.Name), "/")
		if strings.HasPrefix(clean, "ppt/slides/slide") && strings.HasSuffix(clean, ".xml") {
			numStr := strings.TrimSuffix(strings.TrimPrefix(clean, "ppt/slides/slide"), ".xml")
			if n, err := strconv.Atoi(numStr); err == nil && n > 0 {
				slides = append(slides, numberedEntry{num: n, file: f})
			}
		} else if strings.HasPrefix(clean, "ppt/notesSlides/notesSlide") && strings.HasSuffix(clean, ".xml") {
			numStr := strings.TrimSuffix(strings.TrimPrefix(clean, "ppt/notesSlides/notesSlide"), ".xml")
			if n, err := strconv.Atoi(numStr); err == nil && n > 0 {
				notesByNum[n] = f
			}
		}
	}
	if len(slides) == 0 {
		return "", false
	}
	sort.Slice(slides, func(i, j int) bool { return slides[i].num < slides[j].num })

	const maxTotalBytes int64 = 32 << 20
	var readBytes int64
	extractSlideParagraphs := func(f *zip.File) []string {
		if f == nil || readBytes >= maxTotalBytes {
			return nil
		}
		rc, err := f.Open()
		if err != nil {
			return nil
		}
		defer rc.Close()
		raw, err := io.ReadAll(io.LimitReader(rc, min(4<<20, maxTotalBytes-readBytes)))
		if err != nil {
			return nil
		}
		readBytes += int64(len(raw))
		dec := xml.NewDecoder(bytes.NewReader(raw))
		var paras []string
		var cur strings.Builder
		inText := false
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				switch t.Name.Local {
				case "p":
					cur.Reset()
				case "t":
					inText = true
				case "br", "tab":
					cur.WriteByte(' ')
				}
			case xml.EndElement:
				switch t.Name.Local {
				case "t":
					inText = false
				case "p":
					if line := strings.TrimSpace(cur.String()); line != "" {
						paras = append(paras, line)
					}
					cur.Reset()
				}
			case xml.CharData:
				if inText {
					cur.Write(t)
				}
			}
		}
		return paras
	}

	var sb strings.Builder
	for _, sl := range slides {
		paras := extractSlideParagraphs(sl.file)
		noteParas := extractSlideParagraphs(notesByNum[sl.num])
		if len(paras) == 0 && len(noteParas) == 0 {
			continue
		}
		fmt.Fprintf(&sb, "## Slide %d\n\n", sl.num)
		for _, p := range paras {
			sb.WriteString(p)
			sb.WriteString("\n\n")
		}
		if len(noteParas) > 0 {
			fmt.Fprintf(&sb, "> 演讲备注：%s\n\n", strings.Join(noteParas, " "))
		}
	}
	out := strings.TrimSpace(sb.String())
	if out == "" {
		return "", false
	}
	return out, true
}
