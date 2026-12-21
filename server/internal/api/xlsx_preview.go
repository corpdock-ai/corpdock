package api

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"net/url"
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

	sharedStrings, err := parseXLSXSharedStrings(files["xl/sharedStrings.xml"])
	if err != nil {
		return nil, err
	}
	sheets, err := resolveXLSXSheets(files, sheetPaths)
	if err != nil {
		return nil, err
	}
	if len(sheets) == 0 {
		return nil, fmt.Errorf("no worksheets found in xlsx")
	}
	out := make([]xlsxSheetPreview, 0, min(len(sheets), maxSheets))
	for _, sheet := range sheets[:min(len(sheets), maxSheets)] {
		rows, totalRows, trunc, err := parseXLSXWorksheet(files[sheet.Path], sharedStrings, maxRows, maxCols)
		if err != nil {
			return nil, fmt.Errorf("worksheet %q: %w", sheet.Name, err)
		}
		out = append(out, xlsxSheetPreview{
			Name:      sheet.Name,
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

func readZipXMLBytes(f *zip.File, limit int64) ([]byte, error) {
	if f == nil {
		return nil, nil
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("xlsx entry %q exceeds preview size limit", f.Name)
	}
	return b, nil
}

func parseXLSXSharedStrings(f *zip.File) ([]string, error) {
	b, err := readZipXMLBytes(f, 8<<20)
	if err != nil || f == nil {
		return nil, err
	}
	var sst struct {
		XMLName xml.Name `xml:"sst"`
		Items   []struct {
			T string `xml:"t"`
			R []struct {
				T string `xml:"t"`
			} `xml:"r"`
		} `xml:"si"`
	}
	if err := xml.Unmarshal(b, &sst); err != nil {
		return nil, fmt.Errorf("invalid shared strings: %w", err)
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
	return out, nil
}

type xlsxSheetRef struct {
	Name string
	Path string
}

func resolveXLSXSheets(files map[string]*zip.File, fallbackPaths []string) ([]xlsxSheetRef, error) {
	workbook := files["xl/workbook.xml"]
	b, err := readZipXMLBytes(workbook, 1<<20)
	if err != nil {
		return nil, err
	}
	var wb struct {
		XMLName xml.Name `xml:"workbook"`
		Sheets  []struct {
			Name string `xml:"name,attr"`
			ID   string `xml:"id,attr"`
		} `xml:"sheets>sheet"`
	}
	if workbook != nil {
		if err := xml.Unmarshal(b, &wb); err != nil {
			return nil, fmt.Errorf("invalid workbook: %w", err)
		}
	}
	relations := files["xl/_rels/workbook.xml.rels"]
	if relations == nil {
		// Older minimal exports may omit relationships. Retain their
		// conventional numbered worksheet fallback.
		sheets := make([]xlsxSheetRef, 0, len(fallbackPaths))
		for i, p := range fallbackPaths {
			name := fmt.Sprintf("Sheet%d", i+1)
			if i < len(wb.Sheets) && strings.TrimSpace(wb.Sheets[i].Name) != "" {
				name = wb.Sheets[i].Name
			}
			sheets = append(sheets, xlsxSheetRef{Name: name, Path: p})
		}
		return sheets, nil
	}
	b, err = readZipXMLBytes(relations, 1<<20)
	if err != nil {
		return nil, err
	}
	var rels struct {
		XMLName xml.Name `xml:"Relationships"`
		Items   []struct {
			ID         string `xml:"Id,attr"`
			Type       string `xml:"Type,attr"`
			Target     string `xml:"Target,attr"`
			TargetMode string `xml:"TargetMode,attr"`
		} `xml:"Relationship"`
	}
	if err := xml.Unmarshal(b, &rels); err != nil {
		return nil, fmt.Errorf("invalid workbook relationships: %w", err)
	}
	targets := make(map[string]string)
	known := make(map[string]bool)
	for _, rel := range rels.Items {
		known[rel.ID] = true
		if !strings.HasSuffix(rel.Type, "/worksheet") || strings.EqualFold(rel.TargetMode, "External") {
			continue
		}
		target, err := url.PathUnescape(rel.Target)
		if err != nil {
			return nil, fmt.Errorf("invalid worksheet target: %w", err)
		}
		if strings.HasPrefix(target, "/") {
			target = strings.TrimPrefix(path.Clean(target), "/")
		} else {
			target = path.Join("xl", target)
		}
		targets[rel.ID] = target
	}
	sheets := make([]xlsxSheetRef, 0, len(wb.Sheets))
	for _, sheet := range wb.Sheets {
		target, ok := targets[sheet.ID]
		if !ok {
			if !known[sheet.ID] {
				return nil, fmt.Errorf("worksheet %q has no relationship", sheet.Name)
			}
			continue
		}
		if files[target] == nil {
			return nil, fmt.Errorf("worksheet %q missing from archive", sheet.Name)
		}
		sheets = append(sheets, xlsxSheetRef{Name: sheet.Name, Path: target})
	}
	return sheets, nil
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

func parseXLSXWorksheet(f *zip.File, sst []string, maxRows, maxCols int) ([][]string, int, bool, error) {
	b, err := readZipXMLBytes(f, 12<<20)
	if err != nil {
		return nil, 0, false, err
	}
	var ws struct {
		XMLName xml.Name `xml:"worksheet"`
		Rows    []struct {
			Number int `xml:"r,attr"`
			Cells  []struct {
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
	if err := xml.Unmarshal(b, &ws); err != nil {
		return nil, 0, false, err
	}

	totalRows := 0
	rows := make([][]string, 0, min(len(ws.Rows), maxRows))
	maxWidth := 0

	for _, src := range ws.Rows {
		number := src.Number
		if number == 0 {
			number = totalRows + 1
		}
		if number <= totalRows || number > 1048576 {
			return nil, 0, false, fmt.Errorf("invalid worksheet row number %d", number)
		}
		totalRows = number
		if number > maxRows {
			continue
		}
		for len(rows) < number-1 {
			rows = append(rows, nil)
		}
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
				si, err := strconv.Atoi(val)
				if err != nil || si < 0 || si >= len(sst) {
					return nil, 0, false, fmt.Errorf("invalid shared string index %q", val)
				}
				val = sst[si]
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
	for len(rows) < min(totalRows, maxRows) {
		rows = append(rows, nil)
	}
	// Pad rows to uniform width so HTML table columns align neatly
	for i := range rows {
		if rows[i] == nil || len(rows[i]) < maxWidth {
			padded := make([]string, maxWidth)
			copy(padded, rows[i])
			rows[i] = padded
		}
	}
	return rows, totalRows, totalRows > maxRows, nil
}
