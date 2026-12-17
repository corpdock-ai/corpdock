package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// AdaptiveChunker implements core.ChunkingStrategy combining WeKnora's 4 strategies
// (auto / heading / heuristic / fixed), Markdown table & code-block preservation,
// Parent-Child (Small-to-Big) hierarchical splitting, and Anthropic Contextual Retrieval headers.
type AdaptiveChunker struct{}

func NewAdaptiveChunker() *AdaptiveChunker { return &AdaptiveChunker{} }

func (a *AdaptiveChunker) Name() string {
	return "adaptive-chunker (auto/heading/heuristic/fixed + parent-child + table-safe)"
}

func normalizeChunkOpts(opts core.ChunkingOptions) core.ChunkingOptions {
	if opts.Strategy == "" {
		opts.Strategy = "auto"
	}
	if opts.ChunkSize < 100 {
		opts.ChunkSize = 600
	}
	if opts.ChunkOverlap < 0 {
		opts.ChunkOverlap = 0
	}
	if opts.ChunkOverlap >= opts.ChunkSize {
		opts.ChunkOverlap = opts.ChunkSize / 4
	}
	if opts.ParentChunkSize < 300 {
		opts.ParentChunkSize = 2400
	}
	if opts.ChildChunkSize < 80 {
		opts.ChildChunkSize = 400
	}
	if opts.ChildChunkSize >= opts.ParentChunkSize {
		opts.ChildChunkSize = max(120, opts.ParentChunkSize/4)
	}
	if len(opts.Separators) == 0 {
		opts.Separators = []string{"\n\n", "\n", "。", "！", "？", ". ", "! ", "? ", "；", "; "}
	} else {
		// Ensure bilingual sentence fallbacks exist even for legacy KBs whose chunking_config
		// only stored Chinese punctuation (prevents mid-word hard chopping on English prose).
		has := make(map[string]bool, len(opts.Separators))
		for _, s := range opts.Separators {
			has[s] = true
		}
		for _, fb := range []string{". ", "! ", "? ", "；", "; "} {
			if !has[fb] {
				opts.Separators = append(opts.Separators, fb)
			}
		}
	}
	return opts
}

func (a *AdaptiveChunker) Split(markdown string, rawOpts core.ChunkingOptions) []core.ChunkUnit {
	opts := normalizeChunkOpts(rawOpts)
	text := strings.TrimSpace(strings.ReplaceAll(markdown, "\r\n", "\n"))
	if text == "" {
		return nil
	}

	strategy := strings.ToLower(strings.TrimSpace(opts.Strategy))
	if strategy == "auto" {
		if hasMarkdownHeadings(text) {
			strategy = "heading"
		} else {
			strategy = "heuristic"
		}
	}

	if opts.EnableParentChild {
		return a.splitParentChild(text, strategy, opts)
	}

	rawUnits := a.splitFlat(text, strategy, opts.ChunkSize, opts.ChunkOverlap, opts)
	for i := range rawUnits {
		rawUnits[i].Index = i
		rawUnits[i].ParentIndex = -1
		rawUnits[i].ChunkType = "text"
		if opts.EnableContextPrefix {
			rawUnits[i].ContextHeader = buildContextHeader(opts.DocTitle, rawUnits[i].HeadingPath, opts.DocSummary)
		}
	}
	return rawUnits
}

func (a *AdaptiveChunker) splitParentChild(text, strategy string, opts core.ChunkingOptions) []core.ChunkUnit {
	parentOverlap := min(opts.ChunkOverlap, opts.ParentChunkSize/8)
	parents := a.splitFlat(text, strategy, opts.ParentChunkSize, parentOverlap, opts)
	if len(parents) == 0 {
		return nil
	}

	out := make([]core.ChunkUnit, 0, len(parents)*4)
	childOverlap := min(opts.ChunkOverlap, opts.ChildChunkSize/4)

	for _, p := range parents {
		parentIdx := len(out)
		ctxHdr := ""
		if opts.EnableContextPrefix {
			ctxHdr = buildContextHeader(opts.DocTitle, p.HeadingPath, opts.DocSummary)
		}
		out = append(out, core.ChunkUnit{
			Index:         parentIdx,
			ParentIndex:   -1,
			ChunkType:     "parent",
			HeadingPath:   p.HeadingPath,
			ContextHeader: ctxHdr,
			Content:       p.Content,
			Metadata: map[string]any{
				"chunk_role": "parent",
				"strategy":   strategy,
			},
		})

		// Split each parent into laser-focused child chunks (preserve tables/code)
		childOpts := opts
		childOpts.ChunkSize = opts.ChildChunkSize
		childOpts.ChunkOverlap = childOverlap
		children := splitAtomicBlocks(p.Content, p.HeadingPath, opts.ChildChunkSize, childOverlap, opts.Separators, opts.PreserveTables)
		if len(children) == 0 {
			children = []core.ChunkUnit{{HeadingPath: p.HeadingPath, Content: p.Content}}
		}
		for cIdx, ch := range children {
			out = append(out, core.ChunkUnit{
				Index:         len(out),
				ParentIndex:   parentIdx,
				ChunkType:     "child",
				HeadingPath:   firstNonEmpty(ch.HeadingPath, p.HeadingPath),
				ContextHeader: ctxHdr,
				Content:       ch.Content,
				Metadata: map[string]any{
					"chunk_role":  "child",
					"child_order": cIdx,
					"strategy":    strategy,
				},
			})
		}
	}
	return out
}

func (a *AdaptiveChunker) splitFlat(text, strategy string, maxChars, overlap int, opts core.ChunkingOptions) []core.ChunkUnit {
	switch strategy {
	case "fixed":
		return splitFixedWindow(text, opts.DocTitle, maxChars, overlap)
	case "heuristic":
		return splitAtomicBlocks(text, opts.DocTitle, maxChars, overlap, opts.Separators, opts.PreserveTables)
	default: // heading
		return splitByHeadingStructure(text, opts.DocTitle, maxChars, overlap, opts.Separators, opts.PreserveTables, !opts.EnableParentChild)
	}
}

func hasMarkdownHeadings(text string) bool {
	count := 0
	for _, line := range strings.Split(text, "\n") {
		trim := strings.TrimSpace(line)
		if strings.HasPrefix(trim, "# ") || strings.HasPrefix(trim, "## ") || strings.HasPrefix(trim, "### ") {
			count++
			if count >= 1 {
				return true
			}
		}
	}
	return false
}

func buildContextHeader(docTitle, headingPath, docSummary string) string {
	var parts []string
	if strings.TrimSpace(docTitle) != "" {
		parts = append(parts, "文档: "+strings.TrimSpace(docTitle))
	}
	if strings.TrimSpace(headingPath) != "" && headingPath != docTitle {
		parts = append(parts, "章节: "+strings.TrimSpace(headingPath))
	}
	if strings.TrimSpace(docSummary) != "" {
		sumRunes := []rune(strings.TrimSpace(docSummary))
		if len(sumRunes) > 90 {
			sumRunes = sumRunes[:90]
		}
		parts = append(parts, "摘要: "+string(sumRunes))
	}
	if len(parts) == 0 {
		return ""
	}
	return "【" + strings.Join(parts, " | ") + "】"
}

type mdSection struct {
	headingPath string
	body        string
}

func isHeadingOnlyBlock(s string) bool {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return false
	}
	for _, line := range strings.Split(trimmed, "\n") {
		lt := strings.TrimSpace(line)
		if lt == "" {
			continue
		}
		if !(strings.HasPrefix(lt, "# ") || strings.HasPrefix(lt, "## ") || strings.HasPrefix(lt, "### ") || strings.HasPrefix(lt, "#### ")) {
			return false
		}
	}
	return true
}

func isTableOrCodeLine(line string) bool {
	t := strings.TrimSpace(line)
	return (strings.HasPrefix(t, "|") && strings.Count(t, "|") >= 2) ||
		strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~") ||
		strings.HasPrefix(t, "$$") || strings.HasSuffix(t, "$$")
}

func endsWithTableOrCode(s string) bool {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if strings.TrimSpace(lines[i]) != "" {
			return isTableOrCodeLine(lines[i])
		}
	}
	return false
}

func splitByHeadingStructure(text, defaultTitle string, maxChars, overlap int, seps []string, preserveTables bool, mergeTinySiblings bool) []core.ChunkUnit {
	lines := strings.Split(text, "\n")
	var sections []mdSection
	headingStack := [4]string{}
	curHeading := defaultTitle
	var curLines []string
	inFence := false

	flush := func() {
		body := strings.TrimSpace(strings.Join(curLines, "\n"))
		if body != "" {
			sections = append(sections, mdSection{headingPath: curHeading, body: body})
		}
		curLines = nil
	}

	for _, line := range lines {
		trim := strings.TrimSpace(line)
		if strings.HasPrefix(trim, "```") || strings.HasPrefix(trim, "~~~") {
			inFence = !inFence
			curLines = append(curLines, line)
			continue
		}
		if !inFence {
			level := 0
			for level < len(trim) && level < 4 && trim[level] == '#' {
				level++
			}
			if level >= 1 && level <= 4 && len(trim) > level && trim[level] == ' ' {
				flush()
				title := strings.TrimSpace(trim[level+1:])
				headingStack[level-1] = title
				for j := level; j < 4; j++ {
					headingStack[j] = ""
				}
				var path []string
				for _, h := range headingStack {
					if h != "" {
						path = append(path, h)
					}
				}
				curHeading = strings.Join(path, " > ")
				curLines = append(curLines, line)
				continue
			}
		}
		curLines = append(curLines, line)
	}
	flush()

	// 1. Fold heading-only sections (e.g. "# Doc Title" immediately followed by "## Section")
	// forward into the next section so we never emit zero-body orphan heading chunks.
	var folded []mdSection
	var pendingPrefix []string
	for _, sec := range sections {
		if isHeadingOnlyBlock(sec.body) {
			pendingPrefix = append(pendingPrefix, sec.body)
			continue
		}
		if len(pendingPrefix) > 0 {
			sec.body = strings.Join(pendingPrefix, "\n\n") + "\n\n" + sec.body
			pendingPrefix = nil
		}
		folded = append(folded, sec)
	}
	if len(pendingPrefix) > 0 {
		if len(folded) > 0 {
			folded[len(folded)-1].body += "\n\n" + strings.Join(pendingPrefix, "\n\n")
		} else {
			folded = append(folded, mdSection{headingPath: defaultTitle, body: strings.Join(pendingPrefix, "\n\n")})
		}
	}

	// 2. In flat mode, coalesce tiny adjacent sibling sections (e.g. a compact table + its unit/footnote)
	// when combined length stays within maxChars, preserving complete table+context semantics.
	if mergeTinySiblings && len(folded) > 1 {
		var coalesced []mdSection
		for _, sec := range folded {
			if len(coalesced) == 0 {
				coalesced = append(coalesced, sec)
				continue
			}
			prev := &coalesced[len(coalesced)-1]
			prevLen := utf8.RuneCountInString(prev.body)
			curLen := utf8.RuneCountInString(sec.body)
			if prevLen+2+curLen <= maxChars && (prevLen <= maxChars*2/3 || curLen <= maxChars/2) {
				prev.body = prev.body + "\n\n" + sec.body
				if prev.headingPath == "" {
					prev.headingPath = sec.headingPath
				}
				continue
			}
			coalesced = append(coalesced, sec)
		}
		folded = coalesced
	}

	var out []core.ChunkUnit
	for _, sec := range folded {
		if utf8.RuneCountInString(sec.body) <= maxChars {
			out = append(out, core.ChunkUnit{HeadingPath: sec.headingPath, Content: sec.body})
			continue
		}
		sub := splitAtomicBlocks(sec.body, sec.headingPath, maxChars, overlap, seps, preserveTables)
		out = append(out, sub...)
	}
	return out
}

type atomicBlock struct {
	kind string // text | table | code | math
	text string
}

// parseAtomicBlocks separates prose, Markdown tables, fenced code blocks, and LaTeX $$ display-math blocks
// so tables, code fences, and display equations are never broken mid-structure.
func parseAtomicBlocks(text string, preserveTables bool) []atomicBlock {
	lines := strings.Split(text, "\n")
	var blocks []atomicBlock
	var buf []string
	mode := "text"
	fenceMarker := ""

	flush := func() {
		s := strings.TrimSpace(strings.Join(buf, "\n"))
		if s != "" {
			blocks = append(blocks, atomicBlock{kind: mode, text: s})
		}
		buf = nil
	}

	isTableLine := func(l string) bool {
		t := strings.TrimSpace(l)
		return strings.HasPrefix(t, "|") && strings.Count(t, "|") >= 2
	}

	for i := 0; i < len(lines); i++ {
		line := lines[i]
		trim := strings.TrimSpace(line)

		if mode == "code" {
			buf = append(buf, line)
			if strings.HasPrefix(trim, fenceMarker) {
				flush()
				mode = "text"
				fenceMarker = ""
			}
			continue
		}
		if mode == "math" {
			buf = append(buf, line)
			if strings.HasSuffix(trim, "$$") {
				flush()
				mode = "text"
			}
			continue
		}
		if strings.HasPrefix(trim, "```") || strings.HasPrefix(trim, "~~~") {
			flush()
			mode = "code"
			fenceMarker = trim[:3]
			buf = append(buf, line)
			continue
		}
		if strings.HasPrefix(trim, "$$") {
			flush()
			if len(trim) > 4 && strings.HasSuffix(trim, "$$") {
				// Single-line display equation: $$ ... $$
				blocks = append(blocks, atomicBlock{kind: "math", text: trim})
				mode = "text"
			} else {
				mode = "math"
				buf = append(buf, line)
			}
			continue
		}

		if preserveTables && isTableLine(line) {
			if mode != "table" {
				flush()
				mode = "table"
			}
			buf = append(buf, line)
			continue
		}
		if mode == "table" && !isTableLine(line) {
			flush()
			mode = "text"
		}
		buf = append(buf, line)
	}
	flush()
	return blocks
}

// isMarkdownTableSubHeader detects a second-row financial table sub-header immediately below `| --- |`
// such as `| | 2019 | 2018 |` or `| | As Reported | Adjustment | Balances Without Adoption |`
// where the first cell is empty and remaining cells hold column labels/years rather than monetary figures.
func isMarkdownTableSubHeader(line string) bool {
	trimmed := strings.TrimSpace(line)
	if !strings.HasPrefix(trimmed, "|") || strings.Count(trimmed, "|") < 3 {
		return false
	}
	inner := strings.Trim(trimmed, "|")
	cells := strings.Split(inner, "|")
	if len(cells) < 2 || strings.TrimSpace(cells[0]) != "" {
		return false
	}
	nonEmpty := 0
	for _, c := range cells[1:] {
		v := strings.TrimSpace(c)
		if v == "" {
			continue
		}
		nonEmpty++
		// Monetary values like "$1,234", "(500)", "45.2%" indicate a data row, not a sub-header.
		if strings.ContainsAny(v, "$€£¥%()") {
			return false
		}
	}
	return nonEmpty >= 1
}

// splitLargeTable splits an oversized Markdown table cleanly along row boundaries while repeating
// the table header (including multi-row financial sub-headers) on every chunk.
func splitLargeTable(tableMD string, maxChars int) []string {
	lines := strings.Split(strings.TrimSpace(tableMD), "\n")
	if len(lines) <= 3 || utf8.RuneCountInString(tableMD) <= maxChars {
		return []string{tableMD}
	}
	header := ""
	startRow := 0
	if len(lines) >= 2 && strings.Contains(lines[1], "---") {
		header = lines[0] + "\n" + lines[1]
		startRow = 2
		if len(lines) > 3 && isMarkdownTableSubHeader(lines[2]) {
			header += "\n" + lines[2]
			startRow = 3
		}
	}
	var out []string
	cur := header
	for i := startRow; i < len(lines); i++ {
		candidate := cur + "\n" + lines[i]
		if cur != header && utf8.RuneCountInString(candidate) > maxChars {
			// Avoid splitting off a tiny 1-row trailing stub if only 1 short row remains.
			if i == len(lines)-1 && utf8.RuneCountInString(candidate) <= maxChars+160 {
				cur = candidate
				continue
			}
			out = append(out, strings.TrimSpace(cur))
			cur = header
		}
		if cur == "" {
			cur = lines[i]
		} else {
			cur += "\n" + lines[i]
		}
	}
	if strings.TrimSpace(cur) != "" && strings.TrimSpace(cur) != strings.TrimSpace(header) {
		out = append(out, strings.TrimSpace(cur))
	}
	if len(out) == 0 {
		return []string{tableMD}
	}
	return out
}

// splitLargeCodeBlock splits an oversized fenced code block along line boundaries while
// properly closing the fence at the end of each slice and re-opening with the original language tag.
func splitLargeCodeBlock(codeMD string, maxChars int) []string {
	trimmed := strings.TrimSpace(codeMD)
	if utf8.RuneCountInString(trimmed) <= maxChars {
		return []string{trimmed}
	}
	lines := strings.Split(trimmed, "\n")
	if len(lines) < 3 {
		return []string{trimmed}
	}
	openFence := strings.TrimSpace(lines[0])
	fenceMarker := "```"
	if strings.HasPrefix(openFence, "~~~") {
		fenceMarker = "~~~"
	}
	bodyLines := lines[1:]
	if len(bodyLines) > 0 && strings.HasPrefix(strings.TrimSpace(bodyLines[len(bodyLines)-1]), fenceMarker) {
		bodyLines = bodyLines[:len(bodyLines)-1]
	}
	overhead := utf8.RuneCountInString(openFence) + utf8.RuneCountInString(fenceMarker) + 2
	budget := max(120, maxChars-overhead)

	var out []string
	var cur []string
	curLen := 0
	flush := func() {
		if len(cur) == 0 {
			return
		}
		out = append(out, openFence+"\n"+strings.Join(cur, "\n")+"\n"+fenceMarker)
		cur = nil
		curLen = 0
	}
	for _, ln := range bodyLines {
		lnLen := utf8.RuneCountInString(ln) + 1
		if len(cur) > 0 && curLen+lnLen > budget {
			flush()
		}
		cur = append(cur, ln)
		curLen += lnLen
	}
	flush()
	if len(out) == 0 {
		return []string{trimmed}
	}
	return out
}

func splitAtomicBlocks(text, heading string, maxChars, overlap int, seps []string, preserveTables bool) []core.ChunkUnit {
	blocks := parseAtomicBlocks(text, preserveTables)
	var pieces []string
	for _, b := range blocks {
		if b.kind == "table" {
			pieces = append(pieces, splitLargeTable(b.text, maxChars)...)
		} else if b.kind == "code" {
			pieces = append(pieces, splitLargeCodeBlock(b.text, maxChars)...)
		} else if b.kind == "math" {
			pieces = append(pieces, b.text)
		} else {
			pieces = append(pieces, splitTextRecursive(b.text, maxChars, overlap, seps)...)
		}
	}

	// Merge adjacent small pieces cleanly up to maxChars with controlled overlap.
	// Heading-only pieces never flush alone; they attach forward to the following block.
	var merged []string
	cur := ""
	for _, p := range pieces {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if cur == "" {
			cur = p
			continue
		}
		headingSlack := 0
		if isHeadingOnlyBlock(cur) {
			headingSlack = min(400, max(140, utf8.RuneCountInString(cur)+4))
		}
		if utf8.RuneCountInString(cur)+2+utf8.RuneCountInString(p) <= maxChars+headingSlack {
			cur = cur + "\n\n" + p
		} else {
			merged = append(merged, cur)
			// Carry tail overlap only between prose chunks (never chop tables, code fences, or $$ math blocks,
			// and never double-prepend overlap already carried by splitTextRecursive).
			if overlap > 0 && !endsWithTableOrCode(cur) && !isTableOrCodeLine(p) && !isHeadingOnlyBlock(cur) {
				tail := tailRunes(cur, overlap)
				if tail != "" && strings.Count(tail, "$$")%2 == 0 && strings.Count(tail, "```")%2 == 0 &&
					!strings.HasPrefix(p, tail) && !strings.Contains(p[:min(len(p), len(tail)+40)], tail) &&
					utf8.RuneCountInString(tail)+1+utf8.RuneCountInString(p) <= maxChars {
					cur = tail + "\n" + p
					continue
				}
			}
			cur = p
		}
	}
	if strings.TrimSpace(cur) != "" {
		curTrim := strings.TrimSpace(cur)
		// Fold tiny trailing fragment (<80 runes) into preceding prose chunk rather than emitting micro-stubs.
		if len(merged) > 0 && utf8.RuneCountInString(curTrim) < 80 && !isTableOrCodeLine(curTrim) && !endsWithTableOrCode(merged[len(merged)-1]) && utf8.RuneCountInString(merged[len(merged)-1])+2+utf8.RuneCountInString(curTrim) <= maxChars+120 {
			merged[len(merged)-1] = merged[len(merged)-1] + "\n\n" + curTrim
		} else {
			merged = append(merged, curTrim)
		}
	}

	out := make([]core.ChunkUnit, 0, len(merged))
	for _, m := range merged {
		out = append(out, core.ChunkUnit{HeadingPath: heading, Content: m})
	}
	return out
}

func splitTextRecursive(text string, maxChars, overlap int, seps []string) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if utf8.RuneCountInString(text) <= maxChars {
		return []string{text}
	}
	for idx, sep := range seps {
		if sep == "" || !strings.Contains(text, sep) {
			continue
		}
		rawParts := strings.Split(text, sep)
		var out []string
		cur := ""
		for i, part := range rawParts {
			seg := part
			if i < len(rawParts)-1 && (sep == "。" || sep == "！" || sep == "？" || sep == "；" || sep == "; " || sep == ". ") {
				seg += sep
			}
			seg = strings.TrimSpace(seg)
			if seg == "" {
				continue
			}
			if utf8.RuneCountInString(seg) > maxChars {
				if cur != "" {
					out = append(out, cur)
					cur = ""
				}
				sub := splitTextRecursive(seg, maxChars, overlap, seps[idx+1:])
				out = append(out, sub...)
				continue
			}
			joiner := "\n"
			if sep == "\n\n" {
				joiner = "\n\n"
			} else if sep != "\n" {
				joiner = ""
			}
			if cur == "" {
				cur = seg
			} else if utf8.RuneCountInString(cur)+len(joiner)+utf8.RuneCountInString(seg) <= maxChars {
				cur += joiner + seg
			} else {
				out = append(out, cur)
				if overlap > 0 {
					tail := tailRunes(cur, overlap)
					if tail != "" && utf8.RuneCountInString(tail)+len(joiner)+utf8.RuneCountInString(seg) <= maxChars {
						cur = tail + joiner + seg
						continue
					}
				}
				cur = seg
			}
		}
		if cur != "" {
			out = append(out, cur)
		}
		if len(out) > 0 {
			return out
		}
	}
	// Hard rune-window fallback
	return sliceFixedRunes(text, maxChars, overlap)
}

func splitFixedWindow(text, heading string, maxChars, overlap int) []core.ChunkUnit {
	slices := sliceFixedRunes(text, maxChars, overlap)
	out := make([]core.ChunkUnit, 0, len(slices))
	for _, s := range slices {
		out = append(out, core.ChunkUnit{HeadingPath: heading, Content: s})
	}
	return out
}

func isASCIIWordRune(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_'
}

func sliceFixedRunes(text string, maxChars, overlap int) []string {
	if maxChars <= 0 {
		maxChars = 500
	}
	if overlap < 0 {
		overlap = 0
	}
	runes := []rune(text)
	if len(runes) <= maxChars {
		return []string{text}
	}
	var out []string
	start := 0
	for start < len(runes) {
		end := start + maxChars
		if end >= len(runes) {
			end = len(runes)
		} else if isASCIIWordRune(runes[end-1]) && isASCIIWordRune(runes[end]) {
			// Snap backward to a clean whitespace/punctuation boundary so English words are never chopped mid-word.
			lookback := max(start+maxChars/2, end-48)
			for i := end - 1; i > lookback; i-- {
				if unicode.IsSpace(runes[i]) || (!isASCIIWordRune(runes[i]) && runes[i] != '\'' && runes[i] != '-') {
					end = i + 1
					break
				}
			}
		}
		seg := strings.TrimSpace(string(runes[start:end]))
		if seg != "" {
			tinyTail := min(60, maxChars/4)
			if maxChars >= 100 && len(out) > 0 && end == len(runes) && utf8.RuneCountInString(seg) < tinyTail && utf8.RuneCountInString(out[len(out)-1])+1+utf8.RuneCountInString(seg) <= maxChars+80 {
				out[len(out)-1] = out[len(out)-1] + " " + seg
			} else {
				out = append(out, seg)
			}
		}
		if end == len(runes) {
			break
		}
		nextStart := end - overlap
		if nextStart <= start {
			nextStart = end
		} else if nextStart > 0 && nextStart < len(runes) && isASCIIWordRune(runes[nextStart-1]) && isASCIIWordRune(runes[nextStart]) {
			// Snap overlap start forward past partial ASCII word prefix.
			limit := min(end, nextStart+32)
			for i := nextStart; i < limit; i++ {
				if unicode.IsSpace(runes[i]) {
					nextStart = i + 1
					break
				}
			}
		}
		start = nextStart
	}
	return out
}

func tailRunes(s string, maxOverlap int) string {
	if maxOverlap <= 0 {
		return ""
	}
	runes := []rune(strings.TrimSpace(s))
	if len(runes) <= maxOverlap {
		return string(runes)
	}
	idx := len(runes) - maxOverlap
	if idx > 0 && isASCIIWordRune(runes[idx-1]) && isASCIIWordRune(runes[idx]) {
		limit := min(len(runes), idx+32)
		for i := idx; i < limit; i++ {
			if unicode.IsSpace(runes[i]) {
				idx = i + 1
				break
			}
		}
	}
	return strings.TrimSpace(string(runes[idx:]))
}

// GenerateChunkQuestions generates synthetic employee questions for a chunk (WeKnora QuestionGeneration pattern),
// so colloquial queries can hit factual chunks via dedicated question vectors.
func GenerateChunkQuestions(
	ctx context.Context,
	baseURL, apiKey, modelID string,
	chunkText string,
	count int,
	customInstructions string,
) ([]string, error) {
	if strings.TrimSpace(baseURL) == "" || strings.TrimSpace(apiKey) == "" || strings.TrimSpace(modelID) == "" {
		return nil, fmt.Errorf("chat model credentials unavailable")
	}
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return nil, err
	}
	if count <= 0 || count > 10 {
		count = 3
	}
	instr := strings.TrimSpace(customInstructions)
	if instr != "" {
		instr = "\n补充要求：" + instr
	}
	prompt := fmt.Sprintf(`请阅读以下企业知识库片段，生成 %d 个员工在实际工作中可能会用自然口语提问的问题。
要求：只返回严格 JSON 字符串数组（例如 ["问题1","问题2"]），不要输出任何额外说明。%s

知识片段：
%s`, count, instr, truncateRuneStr(chunkText, 1800))

	reqBody, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.2,
		"max_tokens":  400,
		"messages": []map[string]string{
			{"role": "user", "content": prompt},
		},
	})
	endpoint := strings.TrimRight(baseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(reqBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := multimodalHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("question gen HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &parsed) != nil || len(parsed.Choices) == 0 {
		return nil, fmt.Errorf("invalid question gen response")
	}
	txt := strings.TrimSpace(parsed.Choices[0].Message.Content)
	if strings.HasPrefix(txt, "```") {
		txt = strings.TrimPrefix(txt, "```json")
		txt = strings.TrimPrefix(txt, "```")
		txt = strings.TrimSuffix(txt, "```")
		txt = strings.TrimSpace(txt)
	}
	var qs []string
	if err := json.Unmarshal([]byte(txt), &qs); err != nil {
		// Line-based graceful fallback
		for _, line := range strings.Split(txt, "\n") {
			l := strings.TrimSpace(strings.TrimLeft(line, "0123456789.-•*、 "))
			if len([]rune(l)) >= 5 {
				qs = append(qs, l)
			}
		}
	}
	if len(qs) > count {
		qs = qs[:count]
	}
	return qs, nil
}

func truncateRuneStr(s string, maxLen int) string {
	r := []rune(s)
	if len(r) <= maxLen {
		return s
	}
	return string(r[:maxLen])
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
