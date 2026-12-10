package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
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
		opts.Separators = []string{"\n\n", "\n", "。", "！", "？", ". ", "；", "; "}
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
		return splitByHeadingStructure(text, opts.DocTitle, maxChars, overlap, opts.Separators, opts.PreserveTables)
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

func splitByHeadingStructure(text, defaultTitle string, maxChars, overlap int, seps []string, preserveTables bool) []core.ChunkUnit {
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

	var out []core.ChunkUnit
	for _, sec := range sections {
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
	kind string // text | table | code
	text string
}

// parseAtomicBlocks separates prose, Markdown tables, and fenced code blocks so tables/code are never broken mid-row.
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
		if strings.HasPrefix(trim, "```") || strings.HasPrefix(trim, "~~~") {
			flush()
			mode = "code"
			fenceMarker = trim[:3]
			buf = append(buf, line)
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

// splitLargeTable splits an oversized Markdown table cleanly along row boundaries while repeating the table header on every chunk!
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
	}
	var out []string
	cur := header
	for i := startRow; i < len(lines); i++ {
		candidate := cur + "\n" + lines[i]
		if cur != header && utf8.RuneCountInString(candidate) > maxChars {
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

func splitAtomicBlocks(text, heading string, maxChars, overlap int, seps []string, preserveTables bool) []core.ChunkUnit {
	blocks := parseAtomicBlocks(text, preserveTables)
	var pieces []string
	for _, b := range blocks {
		if b.kind == "table" {
			pieces = append(pieces, splitLargeTable(b.text, maxChars)...)
		} else if b.kind == "code" {
			if utf8.RuneCountInString(b.text) <= maxChars {
				pieces = append(pieces, b.text)
			} else {
				pieces = append(pieces, splitTextRecursive(b.text, maxChars, overlap, []string{"\n"})...)
			}
		} else {
			pieces = append(pieces, splitTextRecursive(b.text, maxChars, overlap, seps)...)
		}
	}

	// Merge adjacent small pieces cleanly up to maxChars with controlled overlap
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
		if utf8.RuneCountInString(cur)+2+utf8.RuneCountInString(p) <= maxChars {
			cur = cur + "\n\n" + p
		} else {
			merged = append(merged, cur)
			// Carry tail overlap only across prose (avoid duplicating markdown table headers)
			if overlap > 0 && !strings.HasPrefix(p, "|") && !strings.HasPrefix(p, "```") {
				tail := tailRunes(cur, overlap)
				if tail != "" && utf8.RuneCountInString(tail)+1+utf8.RuneCountInString(p) <= maxChars {
					cur = tail + "\n" + p
					continue
				}
			}
			cur = p
		}
	}
	if strings.TrimSpace(cur) != "" {
		merged = append(merged, strings.TrimSpace(cur))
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
	step := maxChars - overlap
	if step < 1 {
		step = maxChars
	}
	var out []string
	for start := 0; start < len(runes); start += step {
		end := start + maxChars
		if end > len(runes) {
			end = len(runes)
		}
		seg := strings.TrimSpace(string(runes[start:end]))
		if seg != "" {
			out = append(out, seg)
		}
		if end == len(runes) {
			break
		}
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
	return strings.TrimSpace(string(runes[len(runes)-maxOverlap:]))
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

	resp, err := (&http.Client{Timeout: 40 * time.Second}).Do(req)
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
