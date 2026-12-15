package drivers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"log"
	nurl "net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	readability "codeberg.org/readeck/go-readability/v2"
	"github.com/JohannesKaufmann/html-to-markdown/v2/converter"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/base"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/commonmark"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/table"
	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/google/uuid"
)

// ==================== 1. WEKNORA FAQ ENGINE (DEDUP HASH + NEGATIVE QUESTION ANTI-MATCH) ====================

type FAQEntry struct {
	ID                string    `json:"id"`
	KBID              string    `json:"kb_id"`
	DocID             string    `json:"doc_id"`
	StandardQuestion  string    `json:"standard_question"`
	SimilarQuestions  []string  `json:"similar_questions"`
	NegativeQuestions []string  `json:"negative_questions"`
	Answers           []string  `json:"answers"`
	AnswerStrategy    string    `json:"answer_strategy"` // all | random
	TagName           string    `json:"tag_name"`
	IsRecommended     bool      `json:"is_recommended"`
	Enabled           bool      `json:"enabled"`
	ContentHash       string    `json:"content_hash"`
	HasVector         bool      `json:"has_vector"`
	CreatedAt         time.Time `json:"created_at"`
}

// NormalizeFAQQuestion normalizes punctuation, case, and whitespace for dedup & negative-question checks.
func NormalizeFAQQuestion(q string) string {
	q = strings.ToLower(strings.TrimSpace(q))
	var b strings.Builder
	for _, r := range q {
		if unicode.IsSpace(r) || unicode.IsPunct(r) || unicode.IsSymbol(r) {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// FAQContentHash produces a deterministic SHA-256 fingerprint (WeKnora dedup spec).
func FAQContentHash(stdQ string, similarQs []string, answers []string) string {
	normSim := make([]string, 0, len(similarQs))
	for _, s := range similarQs {
		if n := NormalizeFAQQuestion(s); n != "" {
			normSim = append(normSim, n)
		}
	}
	sort.Strings(normSim)

	normAns := make([]string, 0, len(answers))
	for _, a := range answers {
		if t := strings.TrimSpace(a); t != "" {
			normAns = append(normAns, t)
		}
	}
	payload := NormalizeFAQQuestion(stdQ) + "\x00" + strings.Join(normSim, "\x01") + "\x00" + strings.Join(normAns, "\x02")
	sum := sha256.Sum256([]byte(payload))
	return hex.EncodeToString(sum[:])
}

// BuildFAQEmbeddingText builds the indexed text for pgvector & pg_trgm.
// CRITICAL WeKnora design rule: NEVER embed negative_questions into vector content!
func BuildFAQEmbeddingText(stdQ string, similarQs []string, answers []string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "【FAQ 标准问】%s", strings.TrimSpace(stdQ))
	cleanSim := cleanNonEmpty(similarQs)
	if len(cleanSim) > 0 {
		fmt.Fprintf(&b, "\n【相似问法】%s", strings.Join(cleanSim, " | "))
	}
	cleanAns := cleanNonEmpty(answers)
	if len(cleanAns) > 0 {
		fmt.Fprintf(&b, "\n【标准回答】%s", strings.Join(cleanAns, "\n"))
	}
	return b.String()
}

var faqNegStopwords = map[string]bool{
	"如何": true, "怎么": true, "怎样": true, "怎么能": true, "请问": true, "什么": true,
	"为什么": true, "可以": true, "能否": true, "帮我": true, "一下": true, "一下吧": true,
	"一下吗": true, "怎么弄": true, "怎么办": true, "怎么搞": true, "哪里": true, "在哪": true,
	"多少": true, "怎么算": true, "有没有": true,
	"是否": true, "吗": true, "呢": true, "啊": true, "的": true, "了": true, "在": true,
	"是": true, "有": true, "和": true, "与": true, "把": true, "被": true, "让": true,
	"给": true, "我": true, "我们": true, "你": true, "怎么连": true,
	"how": true, "to": true, "the": true, "a": true, "an": true, "is": true, "are": true,
	"can": true, "i": true, "get": true, "what": true, "where": true, "why": true, "do": true, "does": true,
}

func faqSemanticTokens(q string) map[string]struct{} {
	lower := strings.ToLower(strings.TrimSpace(q))
	if lower == "" {
		return nil
	}
	out := make(map[string]struct{}, 8)
	// Extract ASCII alphanumeric words (e.g. wifi, vpn, 8001)
	var cur strings.Builder
	flushASCII := func() {
		if cur.Len() > 0 {
			w := cur.String()
			cur.Reset()
			if len(w) >= 2 && !faqNegStopwords[w] {
				out[w] = struct{}{}
			}
		}
	}
	var zhSpan strings.Builder
	flushZH := func() {
		if zhSpan.Len() == 0 {
			return
		}
		seg := zhSpan.String()
		zhSpan.Reset()
		words := SegmentChineseSearchWords(seg)
		if len(words) == 0 {
			words = []string{seg}
		}
		for _, w := range words {
			w = strings.TrimSpace(w)
			if len([]rune(w)) >= 2 && !faqNegStopwords[w] {
				out[w] = struct{}{}
			}
		}
	}
	for _, r := range lower {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			flushZH()
			cur.WriteRune(r)
		case unicode.Is(unicode.Han, r):
			flushASCII()
			zhSpan.WriteRune(r)
		default:
			flushASCII()
			flushZH()
		}
	}
	flushASCII()
	flushZH()
	return out
}

// MatchesNegativeQuestion returns true when the query matches any configured negative question
// so confusingly similar non-matching FAQs are deterministically suppressed even when an Agent
// rewrites or reorders query terms (e.g. "如何申请访客 WiFi 密码" vs "访客 WiFi 密码申请").
func MatchesNegativeQuestion(query string, negativeQs []string) bool {
	nq := NormalizeFAQQuestion(query)
	if nq == "" || len(negativeQs) == 0 {
		return false
	}
	qTokens := faqSemanticTokens(query)
	for _, neg := range negativeQs {
		nn := NormalizeFAQQuestion(neg)
		if nn == "" {
			continue
		}
		if nq == nn {
			return true
		}
		// 1. High-confidence substring containment when the negative phrase is substantial (>= 4 chars)
		if len([]rune(nn)) >= 4 && (strings.Contains(nq, nn) || strings.Contains(nn, nq)) {
			shorter := float64(min(len([]rune(nq)), len([]rune(nn))))
			longer := float64(max(len([]rune(nq)), len([]rune(nn))))
			if shorter/longer >= 0.65 || strings.Contains(nq, nn) {
				return true
			}
		}
		// 2. Order-invariant gse + ASCII semantic token coverage (handles LLM query reordering
		// while never falsely blocking minimal-pair queries like "北京出差" vs "海外出差").
		if len(qTokens) >= 2 {
			negTokens := faqSemanticTokens(neg)
			if len(negTokens) >= 2 {
				matched := 0
				for tok := range negTokens {
					if _, ok := qTokens[tok]; ok {
						matched++
					}
				}
				qCov := float64(matched) / float64(len(qTokens))
				if matched == len(negTokens) && qCov >= 0.55 {
					return true
				}
			}
		}
	}
	return false
}

// ==================== 2. CLEAN HTML -> MARKDOWN (FOR WEB URL IMPORT) ====================

var (
	reScriptStyle = regexp.MustCompile(`(?is)<(script|style|noscript|svg|iframe|nav|footer|aside)[^>]*>.*?</(script|style|noscript|svg|iframe|nav|footer|aside)>`)
	reTitleTag    = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	reHTMLTag     = regexp.MustCompile(`(?s)<[^>]+>`)
	reMultiBlank  = regexp.MustCompile(`\n{3,}`)
	reHeadingAnch = regexp.MustCompile(`\s*\[\s*[\x{200b}\x{feff}#¶§]?\s*\]\(#[^)\s]+\)`)
)

var htmlToMDConverter = converter.NewConverter(
	converter.WithPlugins(
		base.NewBasePlugin(),
		commonmark.NewCommonmarkPlugin(),
		table.NewTablePlugin(),
	),
)

// CleanHTMLToMarkdown converts fetched or uploaded HTML pages into structured GFM Markdown
// using github.com/JohannesKaufmann/html-to-markdown/v2 (DOM-parsed headings, tables, fenced code blocks,
// lists & links, with <script>/<style>/<nav>/<footer>/<aside> noise cleanly stripped).
func CleanHTMLToMarkdown(rawHTML string) (title string, markdown string) {
	if m := reTitleTag.FindStringSubmatch(rawHTML); len(m) > 1 {
		title = strings.TrimSpace(html.UnescapeString(reHTMLTag.ReplaceAllString(m[1], "")))
	}
	cleaned := reScriptStyle.ReplaceAllString(rawHTML, "\n")
	md, err := htmlToMDConverter.ConvertString(cleaned)
	if err != nil || strings.TrimSpace(md) == "" {
		// Safe plain-text fallback only if DOM conversion fails on severely malformed input
		plain := strings.TrimSpace(html.UnescapeString(reHTMLTag.ReplaceAllString(cleaned, " ")))
		md = strings.Join(strings.Fields(plain), " ")
	}
	md = strings.ReplaceAll(md, "\r\n", "\n")
	md = UnescapeIntrawordMarkdownUnderscores(md)
	md = reHeadingAnch.ReplaceAllString(md, "")
	md = reMultiBlank.ReplaceAllString(strings.TrimSpace(md), "\n\n")
	if title != "" && !strings.HasPrefix(md, "# ") {
		md = "# " + title + "\n\n" + md
	}
	return title, strings.TrimSpace(md)
}

// CleanWebPageToMarkdown combines Mozilla Readability (codeberg.org/readeck/go-readability/v2)
// with html-to-markdown/v2 so real-world web articles and documentation URLs automatically drop
// navbars, sidebars, cookie banners, and comment chrome while preserving tables & code blocks.
// Falls back cleanly to full-DOM CleanHTMLToMarkdown for short or table-heavy portal pages.
func CleanWebPageToMarkdown(rawHTML, pageURL string) (title string, markdown string) {
	parsedURL, _ := nurl.Parse(strings.TrimSpace(pageURL))
	if parsedURL == nil || parsedURL.Scheme == "" {
		parsedURL, _ = nurl.Parse("https://example.local/")
	}
	fallbackTitle, fallbackMD := CleanHTMLToMarkdown(rawHTML)
	// Skip Readability on tiny pages (< 1.5KB) or pages with rich data tables that Readability may over-prune
	if len(rawHTML) < 1500 {
		return fallbackTitle, fallbackMD
	}
	art, err := readability.FromReader(strings.NewReader(rawHTML), parsedURL)
	if err != nil || art.Node == nil {
		return fallbackTitle, fallbackMD
	}
	var htmlBuf bytes.Buffer
	if err := art.RenderHTML(&htmlBuf); err != nil || htmlBuf.Len() == 0 {
		return fallbackTitle, fallbackMD
	}
	_, artMD := CleanHTMLToMarkdown(htmlBuf.String())
	artTitle := strings.TrimSpace(art.Title())
	if artTitle == "" {
		artTitle = fallbackTitle
	}
	// Guard against Readability dropping the main body on non-article dashboard/table pages
	if len([]rune(artMD)) < 120 || (len([]rune(fallbackMD)) > 0 && float64(len([]rune(artMD))) < float64(len([]rune(fallbackMD)))*0.18 && strings.Contains(fallbackMD, "| ---")) {
		return fallbackTitle, fallbackMD
	}
	if artTitle != "" && !strings.HasPrefix(artMD, "# ") {
		artMD = "# " + artTitle + "\n\n" + artMD
	}
	return artTitle, strings.TrimSpace(artMD)
}

// ==================== 3. CUSTOM SEPARATOR CHUNKING ====================

// ChunkWithCustomSeparator splits Markdown using an explicit user-defined separator (e.g. "---", "\n\n", "===")
// while respecting max chunkSize and overlap; falls back to ChunkMarkdownHeaderAware when sep is empty.
func ChunkWithCustomSeparator(filename, md, sep string, chunkSize, chunkOverlap int) ([]StructuredChunk, []string, string) {
	sep = strings.ReplaceAll(sep, `\n`, "\n")
	if strings.TrimSpace(sep) == "" {
		return ChunkMarkdownHeaderAware(filename, md, chunkSize, chunkOverlap)
	}
	if chunkSize < 120 {
		chunkSize = 600
	}
	rawParts := strings.Split(md, sep)
	var chunks []StructuredChunk
	var headings []string
	idx := 0
	for _, part := range rawParts {
		t := strings.TrimSpace(part)
		if t == "" {
			continue
		}
		firstLine := strings.TrimSpace(strings.SplitN(t, "\n", 2)[0])
		hp := strings.TrimLeft(firstLine, "# ")
		if len([]rune(hp)) > 40 {
			hp = string([]rune(hp)[:40])
		}
		if hp != "" && len(headings) < 20 {
			headings = append(headings, hp)
		}
		// If a separated block exceeds chunkSize, further sub-chunk with header-aware splitter
		if len([]rune(t)) > chunkSize*2 {
			sub, _, _ := ChunkMarkdownHeaderAware(filename, t, chunkSize, chunkOverlap)
			for _, sc := range sub {
				sc.Index = idx
				chunks = append(chunks, sc)
				idx++
			}
			continue
		}
		chunks = append(chunks, StructuredChunk{
			Index:       idx,
			HeadingPath: hp,
			Content:     t,
			Metadata:    map[string]any{"separator": sep, "filename": filename},
		})
		idx++
	}
	summary := fmt.Sprintf("《%s》按自定义分隔符切分为 %d 段。", filename, len(chunks))
	return chunks, headings, summary
}

// ==================== 4. PURE PG17 LIGHTWEIGHT KNOWLEDGE GRAPH (ZERO NEO4J) ====================

type KGEntity struct {
	ID          string `json:"id"`
	KBID        string `json:"kb_id"`
	DocID       string `json:"doc_id"`
	Name        string `json:"name"`
	EntityType  string `json:"entity_type"`
	Description string `json:"description"`
}

type KGRelation struct {
	ID           string `json:"id"`
	KBID         string `json:"kb_id"`
	DocID        string `json:"doc_id"`
	SourceEntity string `json:"source_entity"`
	Relation     string `json:"relation"`
	TargetEntity string `json:"target_entity"`
	Evidence     string `json:"evidence"`
}

var (
	reBoldKeyVal = regexp.MustCompile(`\*\*([^*]{2,24})\*\*\s*[：:]\s*([^\n]{2,80})`)
	reAmountRule = regexp.MustCompile(`([^\s，,。；;：:]{2,14})(?:上限|标准|额度|限额|补贴|金额|费用)[为是：:]\s*([0-9¥￥.,]+\s*(?:元|万元|美元|天|小时|%))`)
)

// ExtractKnowledgeGraphDeterministic extracts clean enterprise entities & relations directly from Markdown structure
// (headings, bold policies, key-value rules, numeric caps) so 2C4G SMBs get Knowledge Graph with zero Neo4j or token cost.
func ExtractKnowledgeGraphDeterministic(kbID, docID, filename, md string) ([]KGEntity, []KGRelation) {
	docEntity := strings.TrimSuffix(filename, ".md")
	docEntity = strings.TrimSuffix(docEntity, ".txt")
	if docEntity == "" {
		docEntity = docID
	}

	entityMap := map[string]KGEntity{}
	addEntity := func(name, etype, desc string) {
		name = strings.TrimSpace(name)
		if name == "" || len([]rune(name)) > 48 {
			return
		}
		if _, ok := entityMap[name]; !ok {
			entityMap[name] = KGEntity{
				ID:          "ent-" + uuid.NewString()[:8],
				KBID:        kbID,
				DocID:       docID,
				Name:        name,
				EntityType:  etype,
				Description: desc,
			}
		}
	}

	var rels []KGRelation
	seenRel := map[string]bool{}
	addRel := func(src, rel, dst, ev string) {
		src, dst = strings.TrimSpace(src), strings.TrimSpace(dst)
		if src == "" || dst == "" || src == dst {
			return
		}
		key := src + "|" + rel + "|" + dst
		if seenRel[key] {
			return
		}
		seenRel[key] = true
		if len([]rune(ev)) > 120 {
			ev = string([]rune(ev)[:120]) + "..."
		}
		rels = append(rels, KGRelation{
			ID:           "rel-" + uuid.NewString()[:8],
			KBID:         kbID,
			DocID:        docID,
			SourceEntity: src,
			Relation:     rel,
			TargetEntity: dst,
			Evidence:     ev,
		})
	}

	addEntity(docEntity, "document", "企业知识库源文档")
	currentSection := docEntity

	for _, rawLine := range strings.Split(md, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		// 1. Headings -> policy/section nodes linked to document
		if strings.HasPrefix(line, "#") {
			h := strings.TrimSpace(strings.TrimLeft(line, "#"))
			h = strings.TrimLeft(h, "0123456789.、)）(（一二三四五六七八九十 ")
			if h != "" && len([]rune(h)) <= 32 {
				addEntity(h, "section", "章节主题")
				addRel(docEntity, "包含章节", h, line)
				currentSection = h
			}
			continue
		}

		// 2. Bold **Key**: Value -> concept/rule entity & relation
		for _, m := range reBoldKeyVal.FindAllStringSubmatch(line, -1) {
			k := strings.TrimSpace(m[1])
			v := strings.TrimSpace(m[2])
			addEntity(k, "rule", v)
			addRel(currentSection, "规定", k, line)
			if strings.Contains(v, "审批") || strings.Contains(v, "主管") || strings.Contains(v, "总监") || strings.Contains(v, "财务") {
				addEntity("审批流程", "process", "企业合规审批节点")
				addRel(k, "需要审批", "审批流程", line)
			}
		}

		// 3. Explicit numeric cap / quota rules
		for _, m := range reAmountRule.FindAllStringSubmatch(line, -1) {
			subj := strings.TrimSpace(m[1])
			amt := strings.TrimSpace(m[2])
			addEntity(subj, "policy", line)
			addEntity(amt, "quota", "企业标准额度")
			addRel(subj, "标准限额", amt, line)
			if currentSection != subj {
				addRel(currentSection, "涵盖", subj, line)
			}
		}

		// 4. FAQ Q&A extraction
		if strings.HasPrefix(line, "【FAQ 标准问】") || strings.HasPrefix(line, "Q:") || strings.HasPrefix(line, "Q：") {
			q := strings.TrimPrefix(line, "【FAQ 标准问】")
			q = strings.TrimPrefix(q, "Q:")
			q = strings.TrimPrefix(q, "Q：")
			q = strings.TrimSpace(q)
			if len([]rune(q)) > 30 {
				q = string([]rune(q)[:30])
			}
			if q != "" {
				addEntity(q, "faq", line)
				addRel(docEntity, "收录问答", q, line)
			}
		}
	}

	entities := make([]KGEntity, 0, len(entityMap))
	for _, e := range entityMap {
		entities = append(entities, e)
	}
	sort.Slice(entities, func(i, j int) bool { return entities[i].Name < entities[j].Name })
	return entities, rels
}

// ==================== 5. MULTI-TURN QUERY REWRITER ====================

// NeedsQueryRewrite detects whether a short follow-up prompt contains pronouns/ellipsis that need conversation context.
func NeedsQueryRewrite(query string, history []*schema.Message) bool {
	if len(history) == 0 {
		return false
	}
	q := strings.TrimSpace(query)
	if q == "" || len([]rune(q)) > 48 {
		return false
	}
	triggers := []string{"它", "这个", "那个", "上面", "刚才", "那", "还有呢", "标准呢", "怎么算", "呢？", "呢?", "另外", "其他城市", "二线", "一线"}
	for _, t := range triggers {
		if strings.Contains(q, t) {
			return true
		}
	}
	return len([]rune(q)) <= 10
}

// RewriteFollowUpQuery rewrites a context-dependent follow-up into a standalone search query using the active LLM.
func RewriteFollowUpQuery(ctx context.Context, lm loadedModel, history []*schema.Message, currentQuery string) string {
	if !NeedsQueryRewrite(currentQuery, history) || strings.TrimSpace(lm.APIKey) == "" {
		return currentQuery
	}
	// Take last 4 messages as minimal context
	start := max(0, len(history)-4)
	var sb strings.Builder
	for _, m := range history[start:] {
		role := "用户"
		if m.Role == schema.Assistant {
			role = "助手"
		}
		txt := m.Content
		if r := []rune(txt); len(r) > 200 {
			txt = string(r[:200]) + "..."
		}
		fmt.Fprintf(&sb, "%s: %s\n", role, txt)
	}
	rCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cm, err := openai.NewChatModel(rCtx, &openai.ChatModelConfig{
		BaseURL: lm.BaseURL, APIKey: lm.APIKey, Model: lm.ModelID, Timeout: 8 * time.Second,
	})
	if err != nil {
		return currentQuery
	}
	resp, err := cm.Generate(rCtx, []*schema.Message{
		schema.SystemMessage("你是知识库检索改写器。根据最近对话把用户的指代/省略追问改写为 1 句独立、完整的中文检索关键词问句（不超过 40 字），只输出改写后的问句本身，不要解释。"),
		schema.UserMessage(fmt.Sprintf("最近对话：\n%s\n当前追问：%s", sb.String(), currentQuery)),
	})
	if err != nil || strings.TrimSpace(resp.Content) == "" {
		return currentQuery
	}
	rewritten := strings.TrimSpace(strings.Trim(resp.Content, `"'「」`))
	if rewritten == "" || len([]rune(rewritten)) > 80 {
		return currentQuery
	}
	return rewritten
}

// ==================== 6. PGKnowledgeEngine v0.8 DB METHODS ====================

// RechunkDocument re-slices an existing document's raw_markdown using the full ChunkerV2 pipeline
// (respecting KB Parent-Child, table/code/math preservation, custom separator, and KB-dedicated embeddings)
// while strictly preserving all archived multimodal image chunks (chunk_type='image') and their VLM captions/vectors.
func (p *PGKnowledgeEngine) RechunkDocument(ctx context.Context, kbID, docID string, chunkSize, chunkOverlap int, customSep string) (int, error) {
	var filename, rawMD string
	if err := p.store.Pool.QueryRow(ctx, `SELECT filename, raw_markdown FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID).Scan(&filename, &rawMD); err != nil {
		return 0, fmt.Errorf("文档不存在")
	}
	kbCfg := p.LoadKBConfig(ctx, kbID)
	headings, summary := extractHeadingsAndSummary(rawMD)

	opts := core.ChunkingOptions{
		Strategy:            kbCfg.Chunking.Strategy,
		ChunkSize:           kbCfg.Chunking.ChunkSize,
		ChunkOverlap:        kbCfg.Chunking.ChunkOverlap,
		Separators:          append([]string(nil), kbCfg.Chunking.Separators...),
		EnableParentChild:   kbCfg.Chunking.EnableParentChild,
		ParentChunkSize:     kbCfg.Chunking.ParentChunkSize,
		ChildChunkSize:      kbCfg.Chunking.ChildChunkSize,
		PreserveTables:      kbCfg.Chunking.PreserveTables,
		EnableContextPrefix: kbCfg.Chunking.EnableContextPrefix,
		DocTitle:            filename,
		DocSummary:          summary,
	}
	if chunkSize >= 120 {
		opts.ChunkSize = chunkSize
		if chunkOverlap >= 0 {
			opts.ChunkOverlap = chunkOverlap
		}
	} else if chunkOverlap > 0 {
		opts.ChunkOverlap = chunkOverlap
	}
	cleanSep := strings.TrimSpace(customSep)
	if cleanSep != "" {
		unescapedSep := strings.ReplaceAll(cleanSep, `\n`, "\n")
		opts.Separators = append([]string{unescapedSep}, opts.Separators...)
	}

	chunker := NewAdaptiveChunker()
	var units []core.ChunkUnit
	if cleanSep != "" && !opts.EnableParentChild {
		unescapedSep := strings.ReplaceAll(cleanSep, `\n`, "\n")
		parts := strings.Split(strings.ReplaceAll(rawMD, "\r\n", "\n"), unescapedSep)
		for _, part := range parts {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			units = append(units, chunker.Split(part, opts)...)
		}
	} else {
		units = chunker.Split(rawMD, opts)
	}
	if len(units) == 0 {
		return 0, fmt.Errorf("文档内容为空，无法切片")
	}

	// Pre-assign IDs so child chunks can reference parent DB IDs cleanly
	ids := make([]string, len(units))
	for i := range units {
		ids[i] = "chk-" + uuid.NewString()[:8]
	}

	// Build batched embedding inputs (skip parent container chunks in Parent-Child mode)
	embedIndices := make([]int, 0, len(units))
	embedTexts := make([]string, 0, len(units))
	for i, u := range units {
		if opts.EnableParentChild && u.ChunkType == "parent" {
			continue
		}
		txt := u.Content
		if u.ContextHeader != "" && !strings.HasPrefix(txt, u.ContextHeader) {
			txt = u.ContextHeader + "\n" + txt
		}
		embedIndices = append(embedIndices, i)
		embedTexts = append(embedTexts, txt)
	}

	vecByUnit := map[int][]float32{}
	if emb := p.resolveEmbeddingForKB(ctx, kbCfg); emb != nil && len(embedTexts) > 0 {
		vecsMap, embedErr := embedBatchedSafe(ctx, emb, embedTexts, 24)
		for idx, vec := range vecsMap {
			vecByUnit[embedIndices[idx]] = vec
		}
		if embedErr != nil && len(vecsMap) < len(embedTexts) {
			log.Printf("[rag-v8] RechunkDocument partial embed for %s: %d/%d chunks embedded (lastErr=%v)", docID, len(vecsMap), len(embedTexts), embedErr)
		}
	}

	// Strictly preserve archived multimodal image chunks (chunk_type='image') and only replace text/parent/child chunks
	if _, err := p.store.Pool.Exec(ctx, `DELETE FROM kb_chunks WHERE doc_id=$1 AND COALESCE(chunk_type,'text') <> 'image'`, docID); err != nil {
		return 0, err
	}

	inserted := 0
	for i, u := range units {
		parentID := ""
		if u.ParentIndex >= 0 && u.ParentIndex < len(ids) {
			parentID = ids[u.ParentIndex]
		}
		metaJSON, _ := json.Marshal(u.Metadata)
		if len(metaJSON) == 0 || string(metaJSON) == "null" {
			metaJSON = []byte("{}")
		}
		vec, hasVec := vecByUnit[i]
		var err error
		if hasVec {
			_, err = p.store.Pool.Exec(ctx, `
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, parent_chunk_id, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::vector,$11::jsonb,TRUE)
			`, ids[i], kbID, docID, i, u.HeadingPath, u.ContextHeader, firstNonEmpty(u.ChunkType, "text"), parentID, u.Content, formatVector(vec), string(metaJSON))
		} else {
			_, err = p.store.Pool.Exec(ctx, `
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, parent_chunk_id, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,TRUE)
			`, ids[i], kbID, docID, i, u.HeadingPath, u.ContextHeader, firstNonEmpty(u.ChunkType, "text"), parentID, u.Content, string(metaJSON))
		}
		if err != nil {
			return inserted, err
		}
		inserted++
	}

	// Re-number preserved multimodal image chunks contiguously right after the new text chunks
	preservedImgIDs := []string{}
	if imgRows, qErr := p.store.Pool.Query(ctx, `SELECT id FROM kb_chunks WHERE doc_id=$1 AND chunk_type='image' ORDER BY chunk_index ASC`, docID); qErr == nil {
		for imgRows.Next() {
			var imgID string
			if imgRows.Scan(&imgID) == nil {
				preservedImgIDs = append(preservedImgIDs, imgID)
			}
		}
		imgRows.Close()
	}
	for idx, imgID := range preservedImgIDs {
		_, _ = p.store.Pool.Exec(ctx, `UPDATE kb_chunks SET chunk_index=$1 WHERE id=$2`, inserted+idx, imgID)
	}

	totalChunks := inserted + len(preservedImgIDs)
	if headings == nil {
		headings = []string{}
	}
	headingsJSON, _ := json.Marshal(headings)
	_, err := p.store.Pool.Exec(ctx, `
		UPDATE kb_documents
		SET chunk_count=$1, summary=$2, headings=$3::jsonb, custom_separator=$4, status='indexed'
		WHERE id=$5
	`, totalChunks, summary, string(headingsJSON), customSep, docID)
	return totalChunks, err
}

// ExtractKBGraph extracts lightweight PG17 Knowledge Graph entities & relations for all documents in a KB.
func (p *PGKnowledgeEngine) ExtractKBGraph(ctx context.Context, kbID string) (int, int, error) {
	rows, err := p.store.Pool.Query(ctx, `SELECT id, filename, raw_markdown FROM kb_documents WHERE kb_id=$1`, kbID)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()

	type docRow struct{ id, fn, md string }
	var docs []docRow
	for rows.Next() {
		var d docRow
		if rows.Scan(&d.id, &d.fn, &d.md) == nil {
			docs = append(docs, d)
		}
	}

	_, _ = p.store.Pool.Exec(ctx, `DELETE FROM kb_relations WHERE kb_id=$1`, kbID)
	_, _ = p.store.Pool.Exec(ctx, `DELETE FROM kb_entities WHERE kb_id=$1`, kbID)

	entCount, relCount := 0, 0
	for _, d := range docs {
		ents, rels := ExtractKnowledgeGraphDeterministic(kbID, d.id, d.fn, d.md)
		for _, e := range ents {
			if _, err := p.store.Pool.Exec(ctx, `
				INSERT INTO kb_entities (id, kb_id, doc_id, name, entity_type, description)
				VALUES ($1,$2,$3,$4,$5,$6)
			`, e.ID, e.KBID, e.DocID, e.Name, e.EntityType, e.Description); err == nil {
				entCount++
			}
		}
		for _, r := range rels {
			if _, err := p.store.Pool.Exec(ctx, `
				INSERT INTO kb_relations (id, kb_id, doc_id, source_entity, relation, target_entity, evidence)
				VALUES ($1,$2,$3,$4,$5,$6,$7)
			`, r.ID, r.KBID, r.DocID, r.SourceEntity, r.Relation, r.TargetEntity, r.Evidence); err == nil {
				relCount++
			}
		}
	}
	return entCount, relCount, nil
}

// filterNegativeFAQHits removes FAQ hits whose negative_questions match the query (WeKnora exact anti-match).
func (p *PGKnowledgeEngine) filterNegativeFAQHits(ctx context.Context, query string, hits []RankedHit) []RankedHit {
	if len(hits) == 0 || p == nil || p.store == nil {
		return hits
	}
	faqChunkIDs := make([]string, 0)
	for _, h := range hits {
		if h.DocType == "faq" {
			faqChunkIDs = append(faqChunkIDs, h.ChunkID)
		}
	}
	if len(faqChunkIDs) == 0 {
		return hits
	}
	negByID := map[string][]string{}
	rows, err := p.store.Pool.Query(ctx, `SELECT id, COALESCE(metadata->'negative_questions', '[]'::jsonb) FROM kb_chunks WHERE id = ANY($1::text[])`, faqChunkIDs)
	if err == nil {
		for rows.Next() {
			var cid string
			var raw json.RawMessage
			if rows.Scan(&cid, &raw) == nil {
				var negs []string
				_ = json.Unmarshal(raw, &negs)
				if len(negs) > 0 {
					negByID[cid] = negs
				}
			}
		}
		rows.Close()
	}
	if len(negByID) == 0 {
		return hits
	}
	out := make([]RankedHit, 0, len(hits))
	for _, h := range hits {
		if negs, ok := negByID[h.ChunkID]; ok && MatchesNegativeQuestion(query, negs) {
			continue
		}
		out = append(out, h)
	}
	return out
}

// enrichNeighborContext attaches adjacent #k-1 / #k+1 chunk snippets from the same document (WeKnora neighbor expansion).
// For Parent-Resolved hits, expands adjacent parent sections instead of duplicating the parent's own child chunks.
func (p *PGKnowledgeEngine) enrichNeighborContext(ctx context.Context, hits []RankedHit, window int) {
	if window <= 0 || len(hits) == 0 || p == nil || p.store == nil {
		return
	}
	if window > 2 {
		window = 2
	}
	for i := range hits {
		var curIdx int
		var chunkType, parentID string
		if err := p.store.Pool.QueryRow(ctx, `SELECT chunk_index, COALESCE(chunk_type,'text'), COALESCE(parent_chunk_id,'') FROM kb_chunks WHERE id=$1`, hits[i].ChunkID).Scan(&curIdx, &chunkType, &parentID); err != nil {
			continue
		}
		hits[i].ChunkIndex = curIdx
		var parts []string
		if hits[i].ParentResolved && parentID != "" {
			var parentIdx int
			if err := p.store.Pool.QueryRow(ctx, `SELECT chunk_index FROM kb_chunks WHERE id=$1`, parentID).Scan(&parentIdx); err == nil {
				// Previous parent sections
				if rows, err := p.store.Pool.Query(ctx, `
					SELECT chunk_index, content FROM kb_chunks
					WHERE doc_id=$1 AND enabled=TRUE AND chunk_type='parent' AND chunk_index < $2
					ORDER BY chunk_index DESC LIMIT $3
				`, hits[i].DocumentID, parentIdx, window); err == nil {
					var prevParts []string
					for rows.Next() {
						var idx int
						var txt string
						if rows.Scan(&idx, &txt) == nil {
							if r := []rune(txt); len(r) > 260 {
								txt = string(r[:260]) + "..."
							}
							prevParts = append(prevParts, fmt.Sprintf("[上文 #%d] %s", idx, txt))
						}
					}
					rows.Close()
					for j := len(prevParts) - 1; j >= 0; j-- {
						parts = append(parts, prevParts[j])
					}
				}
				// Next parent sections
				if rows, err := p.store.Pool.Query(ctx, `
					SELECT chunk_index, content FROM kb_chunks
					WHERE doc_id=$1 AND enabled=TRUE AND chunk_type='parent' AND chunk_index > $2
					ORDER BY chunk_index ASC LIMIT $3
				`, hits[i].DocumentID, parentIdx, window); err == nil {
					for rows.Next() {
						var idx int
						var txt string
						if rows.Scan(&idx, &txt) == nil {
							if r := []rune(txt); len(r) > 260 {
								txt = string(r[:260]) + "..."
							}
							parts = append(parts, fmt.Sprintf("[下文 #%d] %s", idx, txt))
						}
					}
					rows.Close()
				}
			}
		} else {
			rows, err := p.store.Pool.Query(ctx, `
				SELECT chunk_index, content FROM kb_chunks
				WHERE doc_id=$1 AND enabled=TRUE AND COALESCE(chunk_type,'text') <> 'parent'
				  AND chunk_index BETWEEN $2 AND $3 AND chunk_index <> $4
				ORDER BY chunk_index ASC
			`, hits[i].DocumentID, curIdx-window, curIdx+window, curIdx)
			if err == nil {
				for rows.Next() {
					var idx int
					var txt string
					if rows.Scan(&idx, &txt) == nil {
						snippet := txt
						if r := []rune(snippet); len(r) > 260 {
							snippet = string(r[:260]) + "..."
						}
						label := "上文"
						if idx > curIdx {
							label = "下文"
						}
						parts = append(parts, fmt.Sprintf("[%s #%d] %s", label, idx, snippet))
					}
				}
				rows.Close()
			}
		}
		if len(parts) > 0 {
			hits[i].NeighborContext = strings.Join(parts, "\n")
		}
	}
}

func cleanNonEmpty(list []string) []string {
	out := make([]string, 0, len(list))
	for _, s := range list {
		if t := strings.TrimSpace(s); t != "" {
			out = append(out, t)
		}
	}
	return out
}
