package drivers

import (
	"encoding/csv"
	"fmt"
	"regexp"
	"strings"
)

// StructuredChunk represents one header-aware overlapping chunk with full breadcrumb context.
type StructuredChunk struct {
	Index       int            `json:"chunk_index"`
	HeadingPath string         `json:"heading_path"`
	Content     string         `json:"content"`
	CharCount   int            `json:"char_count"`
	Metadata    map[string]any `json:"metadata,omitempty"`
}

// FAQPair represents one structured Question/Answer entry.
type FAQPair struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
	Category string `json:"category,omitempty"`
}

var headingRe = regexp.MustCompile(`^(#{1,4})\s+(.+)$`)

// ChunkMarkdownHeaderAware splits Markdown into overlapping chunks while tracking # / ## / ### breadcrumbs
// and prepending [文档 | 章节] headers so embeddings & LLMs never lose context.
func ChunkMarkdownHeaderAware(filename, md string, chunkSize, overlap int) (chunks []StructuredChunk, headings []string, summary string) {
	if chunkSize <= 100 {
		chunkSize = 600
	}
	if overlap < 0 {
		overlap = 0
	}
	if overlap >= chunkSize/2 {
		overlap = chunkSize / 4
	}

	lines := strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n")
	headingStack := make([]string, 4) // H1..H4
	type section struct {
		path string
		body strings.Builder
	}
	var sections []*section
	cur := &section{path: strings.TrimSuffix(filename, ".md")}
	sections = append(sections, cur)

	seenHeadings := map[string]bool{}
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if m := headingRe.FindStringSubmatch(line); m != nil {
			level := len(m[1]) - 1 // 0..3
			title := strings.TrimSpace(m[2])
			headingStack[level] = title
			for j := level + 1; j < len(headingStack); j++ {
				headingStack[j] = ""
			}
			var parts []string
			for _, h := range headingStack {
				if h != "" {
					parts = append(parts, h)
				}
			}
			path := strings.Join(parts, " > ")
			if !seenHeadings[title] && len(headings) < 30 {
				headings = append(headings, title)
				seenHeadings[title] = true
			}
			cur = &section{path: path}
			sections = append(sections, cur)
			continue
		}
		if cur.body.Len() > 0 {
			cur.body.WriteByte('\n')
		}
		cur.body.WriteString(rawLine)
	}

	docBase := strings.TrimSpace(filename)
	idx := 0
	for _, sec := range sections {
		text := strings.TrimSpace(sec.body.String())
		if text == "" {
			continue
		}
		subPieces := splitWithOverlap(text, chunkSize, overlap)
		for _, piece := range subPieces {
			piece = strings.TrimSpace(piece)
			if piece == "" {
				continue
			}
			prefix := ""
			if sec.path != "" {
				prefix = fmt.Sprintf("【%s § %s】\n", docBase, sec.path)
			} else if docBase != "" {
				prefix = fmt.Sprintf("【%s】\n", docBase)
			}
			full := prefix + piece
			chunks = append(chunks, StructuredChunk{
				Index:       idx,
				HeadingPath: sec.path,
				Content:     full,
				CharCount:   len([]rune(full)),
				Metadata: map[string]any{
					"doc_type":     "document",
					"heading_path": sec.path,
					"filename":     filename,
				},
			})
			idx++
		}
	}

	// Build concise auto-summary from headings + opening text (stripping Markdown image embeds & raw URLs)
	var sumB strings.Builder
	if len(headings) > 0 {
		limit := min(6, len(headings))
		sumB.WriteString("章节目录：" + strings.Join(headings[:limit], " / "))
	}
	cleanFlat := stripMarkdownNoiseForSummary(md)
	r := []rune(cleanFlat)
	if len(r) > 120 {
		cleanFlat = string(r[:120]) + "..."
	}
	if sumB.Len() > 0 && cleanFlat != "" {
		sumB.WriteString("。")
	}
	sumB.WriteString(cleanFlat)
	summary = sumB.String()
	return chunks, headings, summary
}

func splitWithOverlap(text string, chunkSize, overlap int) []string {
	runes := []rune(text)
	if len(runes) <= chunkSize {
		return []string{text}
	}

	// Prefer paragraph boundaries when packing, falling back to sentence/rune sliding window
	paras := strings.Split(text, "\n\n")
	var out []string
	var cur strings.Builder

	flushWithOverlap := func() {
		s := strings.TrimSpace(cur.String())
		if s == "" {
			return
		}
		out = append(out, s)
		if overlap > 0 {
			sr := []rune(s)
			if len(sr) > overlap {
				tail := string(sr[len(sr)-overlap:])
				cur.Reset()
				cur.WriteString(tail)
				return
			}
		}
		cur.Reset()
	}

	for _, p := range paras {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		pr := []rune(p)
		if len(pr) > chunkSize {
			if cur.Len() > 0 {
				flushWithOverlap()
				cur.Reset()
			}
			step := max(1, chunkSize-overlap)
			for start := 0; start < len(pr); start += step {
				end := min(len(pr), start+chunkSize)
				// Snap to nearby Chinese/English sentence boundary if possible
				if end < len(pr) {
					for snap := end; snap > start+chunkSize/2; snap-- {
						ch := pr[snap-1]
						if ch == '。' || ch == '！' || ch == '？' || ch == '\n' || ch == ';' || ch == '；' {
							end = snap
							break
						}
					}
				}
				out = append(out, strings.TrimSpace(string(pr[start:end])))
				if end >= len(pr) {
					break
				}
			}
			continue
		}
		if cur.Len() > 0 && len([]rune(cur.String()))+len(pr)+2 > chunkSize {
			flushWithOverlap()
		}
		if cur.Len() > 0 {
			cur.WriteString("\n\n")
		}
		cur.WriteString(p)
	}
	if strings.TrimSpace(cur.String()) != "" {
		last := strings.TrimSpace(cur.String())
		if len(out) == 0 || out[len(out)-1] != last {
			out = append(out, last)
		}
	}
	return out
}

// ParseFAQText parses either 2-column CSV ("问题,答案") or Q:/A: Markdown text into FAQPairs.
func ParseFAQText(raw string) []FAQPair {
	raw = strings.TrimSpace(strings.ReplaceAll(raw, "\r\n", "\n"))
	if raw == "" {
		return nil
	}

	// 1. Try Q:/A: or 问:/答: structured text format first
	if strings.Contains(raw, "Q:") || strings.Contains(raw, "Q：") || strings.Contains(raw, "问:") || strings.Contains(raw, "问：") {
		blocks := strings.Split(raw, "\n\n")
		var pairs []FAQPair
		for _, blk := range blocks {
			var q, a strings.Builder
			inAns := false
			for _, line := range strings.Split(blk, "\n") {
				t := strings.TrimSpace(line)
				if t == "" {
					continue
				}
				switch {
				case strings.HasPrefix(t, "Q:"):
					inAns = false
					q.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "Q:")))
				case strings.HasPrefix(t, "Q："):
					inAns = false
					q.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "Q：")))
				case strings.HasPrefix(t, "问:"):
					inAns = false
					q.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "问:")))
				case strings.HasPrefix(t, "问："):
					inAns = false
					q.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "问：")))
				case strings.HasPrefix(t, "A:"):
					inAns = true
					a.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "A:")))
				case strings.HasPrefix(t, "A："):
					inAns = true
					a.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "A：")))
				case strings.HasPrefix(t, "答:"):
					inAns = true
					a.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "答:")))
				case strings.HasPrefix(t, "答："):
					inAns = true
					a.WriteString(strings.TrimSpace(strings.TrimPrefix(t, "答：")))
				default:
					if inAns {
						if a.Len() > 0 {
							a.WriteByte('\n')
						}
						a.WriteString(t)
					} else if q.Len() > 0 {
						q.WriteString(" " + t)
					}
				}
			}
			if q.Len() > 0 && a.Len() > 0 {
				pairs = append(pairs, FAQPair{Question: q.String(), Answer: a.String()})
			}
		}
		if len(pairs) > 0 {
			return pairs
		}
	}

	// 2. Fallback: CSV ("question,answer" or "问题,答案,分类")
	r := csv.NewReader(strings.NewReader(raw))
	r.FieldsPerRecord = -1
	rows, err := r.ReadAll()
	if err != nil {
		return nil
	}
	var pairs []FAQPair
	for i, row := range rows {
		if len(row) < 2 {
			continue
		}
		q := strings.TrimSpace(row[0])
		a := strings.TrimSpace(row[1])
		if q == "" || a == "" {
			continue
		}
		if i == 0 && (strings.EqualFold(q, "question") || q == "问题" || q == "标准问") {
			continue
		}
		cat := ""
		if len(row) >= 3 {
			cat = strings.TrimSpace(row[2])
		}
		pairs = append(pairs, FAQPair{Question: q, Answer: a, Category: cat})
	}
	return pairs
}
