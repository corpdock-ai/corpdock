package api

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path"
	"sort"
	"strconv"
	"strings"
)

type xlsxSheetPreview struct {
	Name      string     `json:"name"`
	Rows      [][]string `json:"rows"`
	TotalRows int        `json:"total_rows"`
	Truncated bool       `json:"truncated"`
}

// parseXLSXPreview parses standard OOXML .xlsx workbooks using Go stdlib only (no CGo/heavy deps)
// with strict row/column bounds for instant, memory-safe enterprise spreadsheet previews.
func parseXLSXPreview(raw []byte, maxSheets, maxRows, maxCols int) ([]xlsxSheetPreview, error) {
	if maxSheets <= 0 {
		maxSheets = 8
	}
	if maxRows <= 0 {
		maxRows = 120
	}
	if maxCols <= 0 {
		maxCols = 40
	}
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, fmt.Errorf("invalid xlsx archive: %w", err)
	}

	files := make(map[string]*zip.File, len(zr.File))
	var sheetPaths []string
	for _, f := range zr.File {
		norm := strings.TrimPrefix(path.Clean(strings.ReplaceAll(f.Name, "\\", "/")), "/")
		files[norm] = f
		if strings.HasPrefix(norm, "xl/worksheets/sheet") && strings.HasSuffix(norm, ".xml") {
			sheetPaths = append(sheetPaths, norm)
		}
	}
	sort.Slice(sheetPaths, func(i, j int) bool {
		return sheetIndexNum(sheetPaths[i]) < sheetIndexNum(sheetPaths[j])
	})

	// 1. Read shared strings table if present
	sharedStrings := parseXLSXSharedStrings(files["xl/sharedStrings.xml"])

	// 2. Read sheet names from xl/workbook.xml if present
	sheetNames := parseXLSXSheetNames(files["xl/workbook.xml"])

	if len(sheetPaths) == 0 {
		return nil, fmt.Errorf("no worksheets found in xlsx")
	}

	out := make([]xlsxSheetPreview, 0, min(len(sheetPaths), maxSheets))
	for idx, sp := range sheetPaths {
		if idx >= maxSheets {
			break
		}
		name := fmt.Sprintf("Sheet%d", idx+1)
		if idx < len(sheetNames) && strings.TrimSpace(sheetNames[idx]) != "" {
			name = sheetNames[idx]
		}
		rows, totalRows, trunc := parseXLSXWorksheet(files[sp], sharedStrings, maxRows, maxCols)
		out = append(out, xlsxSheetPreview{
			Name:      name,
			Rows:      rows,
			TotalRows: totalRows,
			Truncated: trunc,
		})
	}
	return out, nil
}

func sheetIndexNum(p string) int {
	base := path.Base(p)
	base = strings.TrimPrefix(base, "sheet")
	base = strings.TrimSuffix(base, ".xml")
	n, err := strconv.Atoi(base)
	if err != nil {
		return 9999
	}
	return n
}

func readZipXMLBytes(f *zip.File, limit int64) []byte {
	if f == nil {
		return nil
	}
	rc, err := f.Open()
	if err != nil {
		return nil
	}
	defer rc.Close()
	b, _ := io.ReadAll(io.LimitReader(rc, limit))
	return b
}

func parseXLSXSharedStrings(f *zip.File) []string {
	b := readZipXMLBytes(f, 8<<20)
	if len(b) == 0 {
		return nil
	}
	var sst struct {
		Items []struct {
			T string `xml:"t"`
			R []struct {
				T string `xml:"t"`
			} `xml:"r"`
		} `xml:"si"`
	}
	if xml.Unmarshal(b, &sst) != nil {
		return nil
	}
	out := make([]string, len(sst.Items))
	for i, it := range sst.Items {
		if len(it.R) > 0 {
			var sb strings.Builder
			for _, run := range it.R {
				sb.WriteString(run.T)
			}
			out[i] = sb.String()
		} else {
			out[i] = it.T
		}
	}
	return out
}

func parseXLSXSheetNames(f *zip.File) []string {
	b := readZipXMLBytes(f, 1<<20)
	if len(b) == 0 {
		return nil
	}
	var wb struct {
		Sheets []struct {
			Name string `xml:"name,attr"`
		} `xml:"sheets>sheet"`
	}
	if xml.Unmarshal(b, &wb) != nil {
		return nil
	}
	out := make([]string, 0, len(wb.Sheets))
	for _, s := range wb.Sheets {
		out = append(out, s.Name)
	}
	return out
}

func colLettersToIndex(ref string) int {
	col := 0
	for i := 0; i < len(ref); i++ {
		c := ref[i]
		if c >= 'A' && c <= 'Z' {
			col = col*26 + int(c-'A'+1)
		} else if c >= 'a' && c <= 'z' {
			col = col*26 + int(c-'a'+1)
		} else {
			break
		}
	}
	if col <= 0 {
		return -1
	}
	return col - 1
}

func parseXLSXWorksheet(f *zip.File, sst []string, maxRows, maxCols int) ([][]string, int, bool) {
	b := readZipXMLBytes(f, 12<<20)
	if len(b) == 0 {
		return [][]string{}, 0, false
	}
	var ws struct {
		Rows []struct {
			Cells []struct {
				Ref string `xml:"r,attr"`
				T   string `xml:"t,attr"`
				V   string `xml:"v"`
				IS  struct {
					T string `xml:"t"`
					R []struct {
						T string `xml:"t"`
					} `xml:"r"`
				} `xml:"is"`
			} `xml:"c"`
		} `xml:"sheetData>row"`
	}
	if xml.Unmarshal(b, &ws) != nil {
		return [][]string{}, 0, false
	}

	totalRows := len(ws.Rows)
	truncated := totalRows > maxRows
	limit := min(totalRows, maxRows)
	rows := make([][]string, 0, limit)
	maxWidth := 0

	for rIdx := 0; rIdx < limit; rIdx++ {
		src := ws.Rows[rIdx]
		rowMap := make(map[int]string, len(src.Cells))
		highestCol := -1
		for seqIdx, cell := range src.Cells {
			colIdx := colLettersToIndex(cell.Ref)
			if colIdx < 0 {
				colIdx = seqIdx
			}
			if colIdx >= maxCols {
				continue
			}
			val := strings.TrimSpace(cell.V)
			switch cell.T {
			case "s":
				if si, err := strconv.Atoi(val); err == nil && si >= 0 && si < len(sst) {
					val = sst[si]
				}
			case "inlineStr":
				if len(cell.IS.R) > 0 {
					var sb strings.Builder
					for _, run := range cell.IS.R {
						sb.WriteString(run.T)
					}
					val = sb.String()
				} else {
					val = cell.IS.T
				}
			case "b":
				if val == "1" {
					val = "TRUE"
				} else if val == "0" {
					val = "FALSE"
				}
			}
			rowMap[colIdx] = val
			if colIdx > highestCol {
				highestCol = colIdx
			}
		}
		if highestCol+1 > maxWidth {
			maxWidth = highestCol + 1
		}
		row := make([]string, max(highestCol+1, 0))
		for c, v := range rowMap {
			row[c] = v
		}
		rows = append(rows, row)
	}
	// Pad rows to uniform width so HTML table columns align neatly
	for i := range rows {
		if len(rows[i]) < maxWidth {
			padded := make([]string, maxWidth)
			copy(padded, rows[i])
			rows[i] = padded
		}
	}
	return rows, totalRows, truncated
}
