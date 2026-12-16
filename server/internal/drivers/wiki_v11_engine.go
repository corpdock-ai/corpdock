package drivers

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/schema"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
)

// ==================== 1. WIKI DATA MODELS & WEKNORA LINKIFY / LINT ====================

type WikiSpace struct {
	ID              string     `json:"id"`
	Name            string     `json:"name"`
	Slug            string     `json:"slug"`
	Description     string     `json:"description"`
	SourceType      string     `json:"source_type"` // kb | code | manual
	KBID            string     `json:"kb_id"`
	CodeRepoName    string     `json:"code_repo_name"`
	CodeObjectKey   string     `json:"code_object_key"`
	CodeLocalPath   string     `json:"code_local_path"`
	Granularity     string     `json:"granularity"` // focused | standard | exhaustive
	AutoGenerate    bool       `json:"auto_generate"`
	Status          string     `json:"status"`
	ProgressNote    string     `json:"progress_note"`
	PageCount       int        `json:"page_count"`
	LastGeneratedAt *time.Time `json:"last_generated_at,omitempty"`
	AllowedDeptIDs  []string   `json:"allowed_dept_ids"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type WikiSourceRef struct {
	DocID    string `json:"doc_id,omitempty"`
	Filename string `json:"filename"`
	Line     string `json:"line,omitempty"`
	Excerpt  string `json:"excerpt"`
}

type WikiPage struct {
	ID             string          `json:"id"`
	SpaceID        string          `json:"space_id"`
	Slug           string          `json:"slug"`
	ParentSlug     string          `json:"parent_slug"`
	Title          string          `json:"title"`
	PageType       string          `json:"page_type"`
	Summary        string          `json:"summary"`
	ContentMD      string          `json:"content_md"`
	MermaidCount   int             `json:"mermaid_count"`
	SourceRefs     []WikiSourceRef `json:"source_refs"`
	OutboundLinks  []string        `json:"outbound_links"`
	Backlinks      []WikiBacklink  `json:"backlinks,omitempty"`
	IsHumanEdited  bool            `json:"is_human_edited"`
	LastEditSource string          `json:"last_edit_source"` // pipeline | user | agent | revert
	LastEditor     string          `json:"last_editor"`
	Revision       int             `json:"revision"`
	SortOrder      int             `json:"sort_order"`
	CreatedAt      time.Time       `json:"created_at"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

type WikiBacklink struct {
	PageID   string `json:"page_id"`
	Slug     string `json:"slug"`
	Title    string `json:"title"`
	PageType string `json:"page_type"`
}

type WikiRevision struct {
	ID         string    `json:"id"`
	PageID     string    `json:"page_id"`
	SpaceID    string    `json:"space_id"`
	Revision   int       `json:"revision"`
	Title      string    `json:"title"`
	Summary    string    `json:"summary"`
	ContentMD  string    `json:"content_md"`
	EditSource string    `json:"edit_source"`
	Editor     string    `json:"editor"`
	CreatedAt  time.Time `json:"created_at"`
}

type WikiLintIssue struct {
	Severity  string `json:"severity"` // error | warning | info
	Kind      string `json:"kind"`     // broken_link | orphan_page | stub_page | missing_diagram | stale_source
	PageID    string `json:"page_id,omitempty"`
	PageTitle string `json:"page_title,omitempty"`
	Target    string `json:"target,omitempty"`
	Message   string `json:"message"`
}

type WikiLintReport struct {
	SpaceID     string          `json:"space_id"`
	HealthScore int             `json:"health_score"`
	TotalPages  int             `json:"total_pages"`
	TotalLinks  int             `json:"total_links"`
	BrokenLinks int             `json:"broken_links"`
	OrphanPages int             `json:"orphan_pages"`
	MermaidDiag int             `json:"mermaid_diagrams"`
	Issues      []WikiLintIssue `json:"issues"`
	CheckedAt   time.Time       `json:"checked_at"`
}

var (
	reWikiLink     = regexp.MustCompile(`\[\[([^\]|]+)(?:\|[^\]]+)?\]\]`)
	reMermaidFence = regexp.MustCompile("(?i)```\\s*mermaid\\b")
	reNonSlug      = regexp.MustCompile(`[^a-z0-9\p{Han}-]+`)
)

// ExtractWikiLinks parses [[Target]] or [[Target|Alias]] bi-directional links cleanly.
func ExtractWikiLinks(md string) []string {
	matches := reWikiLink.FindAllStringSubmatch(md, -1)
	seen := map[string]bool{}
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		t := strings.TrimSpace(m[1])
		if t == "" || seen[strings.ToLower(t)] {
			continue
		}
		seen[strings.ToLower(t)] = true
		out = append(out, t)
	}
	return out
}

// formatWikiTitleHints formats sibling page titles unambiguously using [[...]] brackets
// so titles containing Chinese enumeration commas (、) are never mis-split by LLMs.
func formatWikiTitleHints(allTitles []string, selfTitle string) string {
	selfLower := strings.ToLower(strings.TrimSpace(selfTitle))
	out := make([]string, 0, len(allTitles))
	for _, t := range allTitles {
		t = strings.TrimSpace(t)
		if t == "" || strings.ToLower(t) == selfLower {
			continue
		}
		out = append(out, "[["+t+"]]")
	}
	if len(out) == 0 {
		return "（无其他页面）"
	}
	return strings.Join(out, " / ")
}

// NormalizeGeneratedWikiLinks repairs LLM-emitted [[wikilinks]] against the actual planned page titles:
//  1. Exact matches stay intact (preserving optional |Alias).
//  2. Self-links or non-existent phantom links degrade cleanly to bold text instead of broken red links.
//  3. Unambiguous partial title matches (e.g. [[知识库创建]] -> [[知识库创建、模型配置与文档入库指南|知识库创建]])
//     auto-resolve to live clickable links.
func NormalizeGeneratedWikiLinks(md string, validTitles []string, selfTitle string) string {
	exact := make(map[string]string, len(validTitles))
	cleanValid := make([]string, 0, len(validTitles))
	for _, t := range validTitles {
		t = strings.TrimSpace(t)
		if t == "" {
			continue
		}
		exact[strings.ToLower(t)] = t
		cleanValid = append(cleanValid, t)
	}
	selfLower := strings.ToLower(strings.TrimSpace(selfTitle))
	reFull := regexp.MustCompile(`\[\[([^\]|]+)(?:\|([^\]]+))?\]\]`)
	return reFull.ReplaceAllStringFunc(md, func(raw string) string {
		m := reFull.FindStringSubmatch(raw)
		if len(m) < 2 {
			return raw
		}
		target := strings.TrimSpace(m[1])
		alias := ""
		if len(m) >= 3 {
			alias = strings.TrimSpace(m[2])
		}
		if target == "" {
			return ""
		}
		tl := strings.ToLower(target)
		if tl == selfLower {
			if alias != "" {
				return alias
			}
			return target
		}
		if canonical, ok := exact[tl]; ok {
			if alias != "" && alias != canonical {
				return "[[" + canonical + "|" + alias + "]]"
			}
			return "[[" + canonical + "]]"
		}
		if len([]rune(target)) >= 2 {
			var matched []string
			for _, cand := range cleanValid {
				cl := strings.ToLower(cand)
				if cl == selfLower {
					continue
				}
				if strings.Contains(cl, tl) || strings.Contains(tl, cl) {
					matched = append(matched, cand)
				}
			}
			if len(matched) == 1 {
				disp := alias
				if disp == "" {
					disp = target
				}
				if disp == matched[0] {
					return "[[" + matched[0] + "]]"
				}
				return "[[" + matched[0] + "|" + disp + "]]"
			}
		}
		if alias != "" {
			return "**" + alias + "**"
		}
		return "**" + target + "**"
	})
}

// CountMermaidBlocks counts fenced ```mermaid diagrams inside a Wiki page.
func CountMermaidBlocks(md string) int {
	return len(reMermaidFence.FindAllStringIndex(md, -1))
}

func makeWikiSlug(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = strings.ReplaceAll(s, " ", "-")
	s = strings.ReplaceAll(s, "_", "-")
	s = reNonSlug.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		return "page-" + uuid.NewString()[:6]
	}
	if len([]rune(s)) > 48 {
		s = string([]rune(s)[:48])
	}
	return s
}

// ComputeBacklinks builds inbound link references for every page in a Wiki Space.
func ComputeBacklinks(pages []WikiPage) map[string][]WikiBacklink {
	byTitle := map[string]WikiPage{}
	bySlug := map[string]WikiPage{}
	for _, p := range pages {
		byTitle[strings.ToLower(strings.TrimSpace(p.Title))] = p
		bySlug[strings.ToLower(strings.TrimSpace(p.Slug))] = p
	}
	res := make(map[string][]WikiBacklink)
	for _, src := range pages {
		links := src.OutboundLinks
		if len(links) == 0 {
			links = ExtractWikiLinks(src.ContentMD)
		}
		seenTarget := map[string]bool{}
		for _, target := range links {
			k := strings.ToLower(strings.TrimSpace(target))
			dst, ok := byTitle[k]
			if !ok {
				dst, ok = bySlug[k]
			}
			if !ok || dst.ID == src.ID || seenTarget[dst.ID] {
				continue
			}
			seenTarget[dst.ID] = true
			res[dst.ID] = append(res[dst.ID], WikiBacklink{
				PageID: src.ID, Slug: src.Slug, Title: src.Title, PageType: src.PageType,
			})
		}
	}
	return res
}

// EvaluateWikiLint implements WeKnora-style Wiki health diagnostics (broken links, orphans, stubs, missing diagrams, stale KB).
func EvaluateWikiLint(spaceID string, pages []WikiPage, staleSourceNote string) WikiLintReport {
	byTitle := map[string]WikiPage{}
	bySlug := map[string]WikiPage{}
	for _, p := range pages {
		byTitle[strings.ToLower(strings.TrimSpace(p.Title))] = p
		bySlug[strings.ToLower(strings.TrimSpace(p.Slug))] = p
	}
	backlinks := ComputeBacklinks(pages)
	rep := WikiLintReport{
		SpaceID:     spaceID,
		HealthScore: 100,
		TotalPages:  len(pages),
		Issues:      make([]WikiLintIssue, 0),
		CheckedAt:   time.Now().UTC(),
	}

	for _, p := range pages {
		links := ExtractWikiLinks(p.ContentMD)
		rep.TotalLinks += len(links)
		mc := CountMermaidBlocks(p.ContentMD)
		rep.MermaidDiag += mc

		for _, target := range links {
			k := strings.ToLower(strings.TrimSpace(target))
			if _, ok := byTitle[k]; !ok {
				if _, ok2 := bySlug[k]; !ok2 {
					rep.BrokenLinks++
					rep.HealthScore -= 8
					rep.Issues = append(rep.Issues, WikiLintIssue{
						Severity: "error", Kind: "broken_link", PageID: p.ID, PageTitle: p.Title, Target: target,
						Message: fmt.Sprintf("页面「%s」中的双向链接 [[%s]] 指向不存在的条目", p.Title, target),
					})
				}
			}
		}

		if len(pages) > 1 && p.PageType != "overview" && len(backlinks[p.ID]) == 0 {
			rep.OrphanPages++
			rep.HealthScore -= 5
			rep.Issues = append(rep.Issues, WikiLintIssue{
				Severity: "warning", Kind: "orphan_page", PageID: p.ID, PageTitle: p.Title,
				Message: fmt.Sprintf("页面「%s」当前为孤立节点（无任何其他页面反向链接至此）", p.Title),
			})
		}

		if len([]rune(strings.TrimSpace(p.ContentMD))) < 100 {
			rep.HealthScore -= 4
			rep.Issues = append(rep.Issues, WikiLintIssue{
				Severity: "info", Kind: "stub_page", PageID: p.ID, PageTitle: p.Title,
				Message: fmt.Sprintf("页面「%s」正文少于 100 字，建议补充细节或重新生成", p.Title),
			})
		}

		if (p.PageType == "overview" || p.PageType == "architecture") && mc == 0 {
			rep.HealthScore -= 3
			rep.Issues = append(rep.Issues, WikiLintIssue{
				Severity: "info", Kind: "missing_diagram", PageID: p.ID, PageTitle: p.Title,
				Message: fmt.Sprintf("核心架构/总览页「%s」缺少 Mermaid 流程图，建议补充可视化架构图", p.Title),
			})
		}
	}

	if staleSourceNote != "" {
		rep.HealthScore -= 10
		rep.Issues = append(rep.Issues, WikiLintIssue{
			Severity: "warning", Kind: "stale_source",
			Message: staleSourceNote,
		})
	}
	if rep.HealthScore < 0 {
		rep.HealthScore = 0
	}
	return rep
}

// ==================== 2. CODE ZIP DIGEST + OFFLINE SEMBLE SCANNER ====================

type CodeFileDigest struct {
	Path    string
	Lines   int
	Snippet string
}

var allowedCodeExts = map[string]bool{
	".go": true, ".ts": true, ".tsx": true, ".js": true, ".jsx": true, ".py": true,
	".rs": true, ".java": true, ".kt": true, ".sql": true, ".md": true, ".yaml": true,
	".yml": true, ".toml": true, ".json": true, ".sh": true, ".dockerfile": true,
}

func isIgnoredCodePath(p string) bool {
	lp := strings.ToLower(p)
	for _, skip := range []string{"node_modules/", ".git/", "vendor/", "dist/", "build/", "__pycache__/", ".venv/", ".next/", "target/"} {
		if strings.Contains(lp, skip) {
			return true
		}
	}
	base := strings.ToLower(path.Base(p))
	if base == "package-lock.json" || base == "go.sum" || base == "yarn.lock" || base == "pnpm-lock.yaml" || strings.HasPrefix(base, "._") {
		return true
	}
	return false
}

// ExtractCodeDigestFromZip safely extracts source files & line-numbered snippets from an uploaded repository ZIP.
func ExtractCodeDigestFromZip(zipData []byte) ([]CodeFileDigest, string, error) {
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		return nil, "", fmt.Errorf("无法解析代码仓 ZIP 包: %w", err)
	}
	var digests []CodeFileDigest
	var treeLines []string
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		clean := path.Clean(strings.ReplaceAll(f.Name, "\\", "/"))
		if strings.HasPrefix(clean, "/") || strings.Contains(clean, "..") || isIgnoredCodePath(clean) {
			continue
		}
		ext := strings.ToLower(filepath.Ext(clean))
		base := strings.ToLower(path.Base(clean))
		if !allowedCodeExts[ext] && base != "dockerfile" && base != "makefile" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			continue
		}
		raw, _ := io.ReadAll(io.LimitReader(rc, 64*1024))
		_ = rc.Close()
		if bytes.IndexByte(raw, 0) >= 0 {
			continue // skip binary
		}
		text := string(raw)
		lines := strings.Split(text, "\n")
		maxLines := min(len(lines), 120)
		var numbered strings.Builder
		for i := 0; i < maxLines; i++ {
			fmt.Fprintf(&numbered, "%d: %s\n", i+1, lines[i])
		}
		digests = append(digests, CodeFileDigest{
			Path:    clean,
			Lines:   len(lines),
			Snippet: numbered.String(),
		})
		treeLines = append(treeLines, fmt.Sprintf("- %s (%d lines)", clean, len(lines)))
		if len(digests) >= 80 {
			break
		}
	}
	if len(digests) == 0 {
		return nil, "", fmt.Errorf("ZIP 包内未发现可读源码文件（支持 .go/.ts/.tsx/.py/.rs/.java/.sql/.md/.yml 等）")
	}
	sort.Slice(digests, func(i, j int) bool { return digests[i].Path < digests[j].Path })
	sort.Strings(treeLines)
	return digests, strings.Join(treeLines, "\n"), nil
}

// BuildWikiExportZip packs all Wiki pages + _INDEX.md into a downloadable Markdown ZIP bundle.
func BuildWikiExportZip(space WikiSpace, pages []WikiPage) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	var idx strings.Builder
	fmt.Fprintf(&idx, "# %s\n\n%s\n\n## 页面目录\n\n", space.Name, space.Description)
	for _, p := range pages {
		fmt.Fprintf(&idx, "- [%s](./%s.md) (`%s` · Rev %d)\n", p.Title, p.Slug, p.PageType, p.Revision)
		fw, err := zw.Create(p.Slug + ".md")
		if err != nil {
			continue
		}
		header := fmt.Sprintf("---\ntitle: %s\nslug: %s\ntype: %s\nrevision: %d\nedit_source: %s\n---\n\n",
			p.Title, p.Slug, p.PageType, p.Revision, p.LastEditSource)
		_, _ = fw.Write([]byte(header + p.ContentMD))
	}
	if fw, err := zw.Create("_INDEX.md"); err == nil {
		_, _ = fw.Write([]byte(idx.String()))
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ==================== 3. DUAL-SOURCE LIVING WIKI ENGINE ====================

type WikiEngine struct {
	store        *db.Store
	vault        *crypto.Vault
	knowledge    *PGKnowledgeEngine
	sandbox      core.SandboxRuntime
	sandboxImage string
	objectStore  core.ObjectStore
}

func NewWikiEngine(store *db.Store, vault *crypto.Vault, kb *PGKnowledgeEngine, sb core.SandboxRuntime, sbImage string, obj core.ObjectStore) *WikiEngine {
	return &WikiEngine{
		store: store, vault: vault, knowledge: kb, sandbox: sb, sandboxImage: sbImage, objectStore: obj,
	}
}

type plannedWikiPage struct {
	Slug        string   `json:"slug"`
	ParentSlug  string   `json:"parent_slug"`
	Title       string   `json:"title"`
	PageType    string   `json:"page_type"`
	FocusTopics []string `json:"focus_topics"`
	TargetFiles []string `json:"target_files,omitempty"`
}

type WikiGenerateResult struct {
	SpaceID        string `json:"space_id"`
	SourceType     string `json:"source_type"`
	ModeUsed       string `json:"mode_used"`
	PagesCreated   int    `json:"pages_created"`
	PagesUpdated   int    `json:"pages_updated"`
	PagesSkipped   int    `json:"pages_skipped_human_lock"`
	MermaidTotal   int    `json:"mermaid_diagrams"`
	SyncedKBChunks int    `json:"synced_kb_chunks,omitempty"`
	DurationMs     int64  `json:"duration_ms"`
	Note           string `json:"note"`
}

// GenerateWiki runs the 2-stage Living Wiki pipeline for either a Knowledge Base ('kb') or Private Code Repo ('code').
func (w *WikiEngine) GenerateWiki(ctx context.Context, spaceID string, force bool, granularity string) (*WikiGenerateResult, error) {
	return w.GenerateWikiWithProgress(ctx, spaceID, force, granularity, nil)
}

// GenerateWikiWithProgress runs Living Wiki generation with live progress reporting and automatic KB vector sync.
func (w *WikiEngine) GenerateWikiWithProgress(ctx context.Context, spaceID string, force bool, granularity string, onProgress func(pct int, stage, msg string)) (*WikiGenerateResult, error) {
	report := func(pct int, stage, msg string) {
		if onProgress != nil {
			onProgress(pct, stage, msg)
		}
		_, _ = w.store.Pool.Exec(ctx, `UPDATE wiki_spaces SET progress_note=$2, updated_at=NOW() WHERE id=$1`, spaceID, msg)
	}
	start := time.Now()
	var sp WikiSpace
	var kbIDPtr *string
	err := w.store.Pool.QueryRow(ctx, `
		SELECT id, name, slug, description, source_type, kb_id, code_repo_name, code_object_key, code_local_path, granularity
		FROM wiki_spaces WHERE id=$1
	`, spaceID).Scan(&sp.ID, &sp.Name, &sp.Slug, &sp.Description, &sp.SourceType, &kbIDPtr, &sp.CodeRepoName, &sp.CodeObjectKey, &sp.CodeLocalPath, &sp.Granularity)
	if err != nil {
		return nil, fmt.Errorf("Wiki 空间不存在: %w", err)
	}
	if kbIDPtr != nil {
		sp.KBID = *kbIDPtr
	}
	if granularity != "" {
		sp.Granularity = granularity
	}
	if sp.Granularity == "" {
		sp.Granularity = "standard"
	}

	_, _ = w.store.Pool.Exec(ctx, `UPDATE wiki_spaces SET status='generating', progress_note='正在分析源资料并规划 Wiki 目录结构...', updated_at=NOW() WHERE id=$1`, spaceID)
	report(12, "planning", "正在分析源资料并规划 Wiki 章节目录与双向链接...")

	var res *WikiGenerateResult
	switch sp.SourceType {
	case "code":
		res, err = w.generateCodeDeepWiki(ctx, sp, force)
	default:
		res, err = w.generateKBWiki(ctx, sp, force, report)
	}
	if err != nil {
		_, _ = w.store.Pool.Exec(ctx, `UPDATE wiki_spaces SET status='failed', progress_note=$2, updated_at=NOW() WHERE id=$1`, spaceID, err.Error())
		return nil, err
	}

	// Sync generated Wiki synthesis pages back into the linked Knowledge Base as chunk_type='wiki_page'
	// so RAG Hybrid Search + WikiBoostFactor (1.3x) genuinely benefits from the generated Wiki!
	if sp.KBID != "" && w.knowledge != nil {
		report(88, "syncing_rag", "正在将 Wiki 综合条目向量化同步至关联知识库（激活 1.3x 检索加权）...")
		if synced, sErr := w.SyncSpaceToLinkedKB(ctx, sp.ID); sErr == nil && synced > 0 {
			res.SyncedKBChunks = synced
			res.Note += fmt.Sprintf(" · 已同步 %d 条 Wiki 向量切片至关联知识库", synced)
		}
	}
	res.DurationMs = time.Since(start).Milliseconds()

	var totalPages int
	_ = w.store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM wiki_pages WHERE space_id=$1`, spaceID).Scan(&totalPages)
	_, _ = w.store.Pool.Exec(ctx, `
		UPDATE wiki_spaces
		SET status='ready', page_count=$2, progress_note=$3, last_generated_at=NOW(), updated_at=NOW()
		WHERE id=$1
	`, spaceID, totalPages, res.Note)
	return res, nil
}

// SyncSpaceToLinkedKB indexes a KB-linked Wiki space's pages into kb_chunks with chunk_type='wiki_page'
// so RAG retrieval & WikiBoostFactor actively leverage Wiki cross-document syntheses and architecture maps.
func (w *WikiEngine) SyncSpaceToLinkedKB(ctx context.Context, spaceID string) (int, error) {
	if w == nil || w.store == nil || w.knowledge == nil {
		return 0, nil
	}
	var spName string
	var kbIDPtr *string
	if err := w.store.Pool.QueryRow(ctx, `SELECT name, kb_id FROM wiki_spaces WHERE id=$1`, spaceID).Scan(&spName, &kbIDPtr); err != nil || kbIDPtr == nil || strings.TrimSpace(*kbIDPtr) == "" {
		return 0, nil
	}
	kbID := strings.TrimSpace(*kbIDPtr)
	var kbExists bool
	if err := w.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM knowledge_bases WHERE id=$1)`, kbID).Scan(&kbExists); err != nil || !kbExists {
		return 0, nil
	}
	pages, err := w.ListPages(ctx, spaceID)
	if err != nil || len(pages) == 0 {
		return 0, err
	}

	docID := "doc-wiki-" + sanitizeID(spaceID)
	docTitle := "[Wiki] " + spName + ".md"
	var combinedMD strings.Builder
	texts := make([]string, 0, len(pages))
	headings := make([]string, 0, len(pages))
	for _, pg := range pages {
		body := strings.TrimSpace(pg.ContentMD)
		if body == "" {
			continue
		}
		chunkText := fmt.Sprintf("# %s\n\n%s", pg.Title, body)
		if len([]rune(chunkText)) > 3600 {
			chunkText = string([]rune(chunkText)[:3600])
		}
		texts = append(texts, chunkText)
		headings = append(headings, pg.Title)
		fmt.Fprintf(&combinedMD, "%s\n\n---\n\n", chunkText)
	}
	if len(texts) == 0 {
		return 0, nil
	}

	// Upsert virtual wiki_sync document so citations resolve cleanly to the Wiki space
	combinedStr := combinedMD.String()
	_, err = w.store.Pool.Exec(ctx, `
		INSERT INTO kb_documents (id, kb_id, filename, doc_type, parser_used, raw_markdown, char_count, status, chunk_count, created_at)
		VALUES ($1,$2,$3,'wiki_sync','corpdock:wiki-sync',$4,$5,'indexed',$6,NOW())
		ON CONFLICT (id) DO UPDATE
		SET filename=EXCLUDED.filename, raw_markdown=EXCLUDED.raw_markdown, char_count=EXCLUDED.char_count, status='indexed', chunk_count=EXCLUDED.chunk_count, parser_used='corpdock:wiki-sync'
	`, docID, kbID, docTitle, combinedStr, len([]rune(combinedStr)), len(texts))
	if err != nil {
		return 0, err
	}
	_, _ = w.store.Pool.Exec(ctx, `DELETE FROM kb_chunks WHERE doc_id=$1`, docID)

	kbCfg := w.knowledge.LoadKBConfig(ctx, kbID)
	vecMap := map[int][]float32{}
	if emb := w.knowledge.resolveEmbeddingForKB(ctx, kbCfg); emb != nil {
		vecMap, _ = embedBatchedSafe(ctx, emb, texts, 24)
	}
	inserted := 0
	for i, text := range texts {
		cid := fmt.Sprintf("chk-wiki-%s-%02d", sanitizeID(spaceID), i+1)
		metaJSON, _ := json.Marshal(map[string]any{"source": "living_wiki", "wiki_space_id": spaceID, "page_title": headings[i]})
		if vec, ok := vecMap[i]; ok && len(vec) > 0 {
			_, insErr := w.store.Pool.Exec(ctx, `
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, content, embedding, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,'wiki_page',$7,$8::vector,$9::jsonb,TRUE)
			`, cid, kbID, docID, i, headings[i], "[Living Wiki] "+spName+" · "+headings[i], text, formatVector(vec), string(metaJSON))
			if insErr == nil {
				inserted++
			}
		} else {
			_, insErr := w.store.Pool.Exec(ctx, `
				INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, context_header, chunk_type, content, metadata, enabled)
				VALUES ($1,$2,$3,$4,$5,$6,'wiki_page',$7,$8::jsonb,TRUE)
			`, cid, kbID, docID, i, headings[i], "[Living Wiki] "+spName+" · "+headings[i], text, string(metaJSON))
			if insErr == nil {
				inserted++
			}
		}
	}
	return inserted, nil
}

func (w *WikiEngine) buildChatModel(ctx context.Context) (*openai.ChatModel, string, bool) {
	baseURL, apiKey, modelID, ok := w.knowledge.resolveActiveChatModel(ctx)
	if !ok {
		return nil, "", false
	}
	cm, err := openai.NewChatModel(ctx, &openai.ChatModelConfig{
		BaseURL: baseURL,
		APIKey:  apiKey,
		Model:   modelID,
	})
	if err != nil {
		return nil, "", false
	}
	return cm, modelID, true
}

func (w *WikiEngine) generateKBWiki(ctx context.Context, sp WikiSpace, force bool, report func(int, string, string)) (*WikiGenerateResult, error) {
	if sp.KBID == "" {
		return nil, fmt.Errorf("该 Wiki 空间尚未绑定知识库")
	}
	type docRow struct {
		ID       string
		Filename string
		MD       string
		Summary  string
	}
	rows, err := w.store.Pool.Query(ctx, `SELECT id, filename, raw_markdown, COALESCE(summary,'') FROM kb_documents WHERE kb_id=$1 AND COALESCE(doc_type,'document') <> 'wiki_sync' ORDER BY created_at ASC`, sp.KBID)
	if err != nil {
		return nil, err
	}
	var docs []docRow
	for rows.Next() {
		var d docRow
		if rows.Scan(&d.ID, &d.Filename, &d.MD, &d.Summary) == nil && strings.TrimSpace(d.MD) != "" {
			docs = append(docs, d)
		}
	}
	rows.Close()
	if len(docs) == 0 {
		return nil, fmt.Errorf("绑定的知识库下暂无可生成 Wiki 的文档")
	}

	// Gather existing Knowledge Graph triples as extra structural context
	var graphLines []string
	if gRows, err := w.store.Pool.Query(ctx, `SELECT source_entity, relation, target_entity FROM kb_relations WHERE kb_id=$1 ORDER BY weight DESC LIMIT 30`, sp.KBID); err == nil {
		for gRows.Next() {
			var s, r, t string
			if gRows.Scan(&s, &r, &t) == nil {
				graphLines = append(graphLines, fmt.Sprintf("%s --(%s)--> %s", s, r, t))
			}
		}
		gRows.Close()
	}

	var corpus strings.Builder
	var defaultRefs []WikiSourceRef
	for i, d := range docs {
		snip := d.MD
		if len([]rune(snip)) > 2600 {
			snip = string([]rune(snip)[:2600]) + "\n...(略)"
		}
		fmt.Fprintf(&corpus, "### 文档 [%d]：%s (doc_id=%s)\n%s\n\n", i+1, d.Filename, d.ID, snip)
		ex := d.Summary
		if ex == "" {
			r := []rune(strings.ReplaceAll(d.MD, "\n", " "))
			if len(r) > 90 {
				ex = string(r[:90]) + "..."
			} else {
				ex = string(r)
			}
		}
		defaultRefs = append(defaultRefs, WikiSourceRef{DocID: d.ID, Filename: d.Filename, Excerpt: ex})
	}
	graphCtx := ""
	if len(graphLines) > 0 {
		graphCtx = "\n\n### 已抽取的知识图谱关键关系：\n" + strings.Join(graphLines, "\n")
	}

	pageTarget := 4
	if sp.Granularity == "focused" {
		pageTarget = 3
	} else if sp.Granularity == "exhaustive" {
		pageTarget = 6
	}

	cm, modelID, hasLLM := w.buildChatModel(ctx)
	var plan []plannedWikiPage
	modeUsed := "deterministic-fallback"

	if hasLLM {
		modeUsed = "llm:" + modelID
		planPrompt := fmt.Sprintf(`你是腾讯 WeKnora 级企业知识 Wiki 架构师。请阅读以下企业知识库资料，规划一个结构清晰、互相关联的 Living Wiki 目录（共 %d 篇页面）。
要求：
1. 第一篇必须是 slug="overview"、page_type="overview" 的全景导航页。
2. 其余页面按业务主题拆解（page_type 可选 policy | guide | process | concept | reference），设置合理的 parent_slug="overview"。
3. 只返回合法 JSON 数组：
[{"slug":"overview","parent_slug":"","title":"...","page_type":"overview","focus_topics":["..."]},{"slug":"...","parent_slug":"overview","title":"...","page_type":"policy","focus_topics":["..."]}]`, pageTarget)

		pCtx, cancel := context.WithTimeout(ctx, 110*time.Second)
		pResp, pErr := cm.Generate(pCtx, []*schema.Message{
			schema.SystemMessage(planPrompt),
			schema.UserMessage(corpus.String() + graphCtx),
		})
		cancel()
		if pErr == nil && pResp != nil {
			_ = json.Unmarshal([]byte(ExtractJSONFromLLM(pResp.Content)), &plan)
		}
	}

	if len(plan) == 0 {
		plan = append(plan, plannedWikiPage{
			Slug: "overview", ParentSlug: "", Title: sp.Name + " · 全景导航", PageType: "overview",
			FocusTopics: []string{"核心制度总览", "关键审批与流程"},
		})
		for i, d := range docs {
			if i >= pageTarget-1 {
				break
			}
			title := strings.TrimSuffix(strings.TrimSuffix(d.Filename, ".md"), ".txt")
			plan = append(plan, plannedWikiPage{
				Slug: makeWikiSlug(title), ParentSlug: "overview", Title: title, PageType: "policy",
				FocusTopics: []string{title},
			})
		}
	}

	allTitles := make([]string, 0, len(plan))
	for _, pp := range plan {
		allTitles = append(allTitles, pp.Title)
	}

	res := &WikiGenerateResult{SpaceID: sp.ID, SourceType: "kb", ModeUsed: modeUsed}
	if report != nil {
		report(24, "writing_pages", fmt.Sprintf("目录规划完成，正在并发撰写 %d 个 Wiki 页面与 Mermaid 架构图...", len(plan)))
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	var completedPages int
	sem := make(chan struct{}, 3)
	for idx, pp := range plan {
		wg.Add(1)
		sem <- struct{}{}
		go func(idx int, pp plannedWikiPage) {
			defer wg.Done()
			defer func() { <-sem }()
			defer func() {
				if report != nil {
					mu.Lock()
					completedPages++
					done := completedPages
					mu.Unlock()
					pct := 25 + int(float64(done)/float64(max(1, len(plan)))*58)
					report(pct, "writing_pages", fmt.Sprintf("已完成 %d/%d 页撰写：《%s》", done, len(plan), pp.Title))
				}
			}()
			slug := makeWikiSlug(pp.Slug)
			if idx == 0 {
				slug = "overview"
			}
			var contentMD, summary string
			if hasLLM {
				needDiagram := pp.PageType == "overview" || pp.PageType == "architecture" || pp.PageType == "process" || idx == 0
				diagInstr := "如涉及多步骤流转或层级关系，请附带一段合法的 Mermaid 流程图（使用 ```mermaid 代码块，所有含中文/括号的节点文字必须加双引号，例如 A[\"直属主管审批\"]）。"
				if needDiagram {
					diagInstr = "必须在正文中包含 1 个合法清晰的 ```mermaid 流程图（flowchart LR 或 flowchart TD，且所有中文节点文本必须用双引号包裹，如 A[\"节点名\"] --> B[\"下一节点\"]）。"
				}
				writeSys := fmt.Sprintf(`你是企业 Living Wiki 专家作者。请基于提供的企业文档撰写 Wiki 页面《%s》。
写作规范：
1. 必须忠于原文，关键数字、额度、审批角色处标注引用编号 [1][2]（对应文档序号）。
2. 请使用下方带双中括号的完整页面标题建立双向链接（严禁拆分标题中的顿号或发明不存在的链接）：%s（至少自然引用 1~2 个）。
3. %s
4. 用规范中文 Markdown（含二级标题、要点列表、必要时简洁对比表），字数 350~900 字，直接输出 Markdown 正文（以 # %s 开头），不要包裹外层代码块。`,
					pp.Title, formatWikiTitleHints(allTitles, pp.Title), diagInstr, pp.Title)

				wCtx, cancel := context.WithTimeout(ctx, 110*time.Second)
				wResp, wErr := cm.Generate(wCtx, []*schema.Message{
					schema.SystemMessage(writeSys),
					schema.UserMessage(fmt.Sprintf("页面主题要点：%v\n\n源知识库资料：\n%s%s", pp.FocusTopics, corpus.String(), graphCtx)),
				})
				cancel()
				if wErr == nil && wResp != nil && strings.TrimSpace(wResp.Content) != "" {
					contentMD = strings.TrimSpace(wResp.Content)
				}
			}

			if contentMD == "" {
				var sb strings.Builder
				fmt.Fprintf(&sb, "# %s\n\n", pp.Title)
				if idx == 0 {
					sb.WriteString("本页面由 CorpDock Living Wiki 引擎基于知识库源文档自动梳理生成。\n\n## 核心目录导航\n")
					for _, t := range allTitles[1:] {
						fmt.Fprintf(&sb, "- [[%s]]\n", t)
					}
					sb.WriteString("\n## 文档流转总览\n\n```mermaid\nflowchart LR\n  A[\"企业源文档入库\"] --> B[\"混合切分与向量化\"]\n  B --> C[\"知识图谱抽取\"]\n  C --> D[\"Living Wiki 自动合成\"]\n```\n")
				} else {
					fmt.Fprintf(&sb, "返回总览：[[%s]]\n\n", allTitles[0])
					if idx-1 < len(docs) {
						sb.WriteString(docs[idx-1].MD)
					}
				}
				contentMD = sb.String()
			}

			contentMD = NormalizeGeneratedWikiLinks(contentMD, allTitles, pp.Title)
			summary = extractFirstSummaryLine(contentMD, pp.Title)
			action, mc, err := w.upsertGeneratedPage(ctx, sp.ID, slug, pp.ParentSlug, pp.Title, pp.PageType, summary, contentMD, defaultRefs, (idx+1)*10, force)
			if err != nil {
				return
			}
			mu.Lock()
			res.MermaidTotal += mc
			switch action {
			case "created":
				res.PagesCreated++
			case "updated":
				res.PagesUpdated++
			case "skipped":
				res.PagesSkipped++
			}
			mu.Unlock()
		}(idx, pp)
	}
	wg.Wait()

	// Prune obsolete AI-generated pages whose slugs were dropped by the new Wiki plan
	// (human-edited pages remain strictly protected via is_human_edited = FALSE).
	plannedSlugs := make([]string, 0, len(plan))
	for _, pp := range plan {
		sl := makeWikiSlug(pp.Slug)
		if sl == "" {
			sl = makeWikiSlug(pp.Title)
		}
		if sl != "" {
			plannedSlugs = append(plannedSlugs, sl)
		}
	}
	if len(plannedSlugs) > 0 {
		_, _ = w.store.Pool.Exec(ctx, `
			DELETE FROM wiki_pages
			WHERE space_id=$1 AND is_human_edited=FALSE AND NOT (slug = ANY($2::text[]))
		`, sp.ID, plannedSlugs)
	}

	res.Note = fmt.Sprintf("已完成知识库 Wiki 合成（%s）：新建 %d 页、更新 %d 页、人工锁保护跳过 %d 页、含 %d 张 Mermaid 图",
		modeUsed, res.PagesCreated, res.PagesUpdated, res.PagesSkipped, res.MermaidTotal)
	return res, nil
}

// generateCodeDeepWiki builds a Private Codebase DeepWiki using uploaded ZIP + offline Semble semantic retrieval inside sandbox!
func (w *WikiEngine) generateCodeDeepWiki(ctx context.Context, sp WikiSpace, force bool) (*WikiGenerateResult, error) {
	if sp.CodeObjectKey == "" {
		return nil, fmt.Errorf("请先上传私有代码仓 .zip 包再执行 DeepWiki 生成")
	}
	if w.objectStore == nil {
		return nil, fmt.Errorf("对象存储未初始化，无法读取代码仓包")
	}
	rc, _, err := w.objectStore.Get(ctx, sp.CodeObjectKey)
	if err != nil {
		return nil, fmt.Errorf("读取已上传代码包 (%s) 失败: %w", sp.CodeObjectKey, err)
	}
	const maxCodeZipBytes = 64 << 20
	zipBytes, err := io.ReadAll(io.LimitReader(rc, maxCodeZipBytes+1))
	_ = rc.Close()
	if err != nil {
		return nil, err
	}
	if len(zipBytes) > maxCodeZipBytes {
		return nil, fmt.Errorf("代码仓压缩包超过 64MB 安全上限，请剔除构建产物与大二进制文件后重新上传")
	}

	digests, treeText, err := ExtractCodeDigestFromZip(zipBytes)
	if err != nil {
		return nil, err
	}

	// Best-effort offline MinishLab Semble indexing inside isolated sandbox for real semantic code retrieval!
	sembleSummary := ""
	sembleUsed := false
	if w.sandbox != nil && w.sandboxImage != "" {
		sbSess := "wiki-code-" + sanitizeID(sp.ID)
		if rtID, sbErr := w.sandbox.Create(ctx, sbSess, w.sandboxImage); sbErr == nil {
			if upErr := w.sandbox.UploadFile(ctx, sbSess, "uploads/repo.zip", bytes.NewReader(zipBytes)); upErr == nil {
				// Unzip inside sandbox and run offline Semble semantic search across architecture entrypoints
				cmd := `rm -rf /workspace/repo && mkdir -p /workspace/repo && python3 -c "import zipfile; zipfile.ZipFile('/workspace/uploads/repo.zip').extractall('/workspace/repo')" && semble search "main server router architecture api handlers models database" /workspace/repo --top-k 6 --mode hybrid 2>&1 || true`
				if execRes, exErr := w.sandbox.Exec(ctx, rtID, []string{"sh", "-lc", cmd}); exErr == nil && strings.TrimSpace(execRes.Stdout) != "" {
					sembleSummary = execRes.Stdout
					if len([]rune(sembleSummary)) > 2600 {
						sembleSummary = string([]rune(sembleSummary)[:2600])
					}
					sembleUsed = true
				}
			}
			_ = w.sandbox.Destroy(ctx, rtID)
		}
	}

	var codeCorpus strings.Builder
	fmt.Fprintf(&codeCorpus, "## 仓库名称：%s\n\n## 文件目录树（共 %d 个源码文件）：\n%s\n\n", sp.CodeRepoName, len(digests), treeText)
	if sembleUsed {
		fmt.Fprintf(&codeCorpus, "## MinishLab Semble 离线语义检索核心入口命中：\n%s\n\n", sembleSummary)
	}
	codeCorpus.WriteString("## 关键源码摘录（带行号）：\n")
	var refs []WikiSourceRef
	for i, d := range digests {
		if i >= 12 {
			break
		}
		snip := d.Snippet
		if len([]rune(snip)) > 1400 {
			snip = string([]rune(snip)[:1400]) + "\n...(略)"
		}
		fmt.Fprintf(&codeCorpus, "### File [%d]: %s (%d lines)\n```\n%s\n```\n\n", i+1, d.Path, d.Lines, snip)
		refs = append(refs, WikiSourceRef{
			Filename: d.Path,
			Line:     fmt.Sprintf("L1-L%d", min(d.Lines, 120)),
			Excerpt:  fmt.Sprintf("%s (%d 行源码)", d.Path, d.Lines),
		})
	}

	cm, modelID, hasLLM := w.buildChatModel(ctx)
	modeUsed := "code-deterministic"
	if hasLLM {
		modeUsed = "deepwiki-llm:" + modelID
		if sembleUsed {
			modeUsed += "+semble-offline"
		}
	}

	plan := []plannedWikiPage{
		{Slug: "overview", ParentSlug: "", Title: sp.CodeRepoName + " · 系统架构总览", PageType: "overview", FocusTopics: []string{"项目定位", "目录结构", "技术栈", "核心架构图"}},
		{Slug: "core-modules", ParentSlug: "overview", Title: "核心模块与关键源码拆解", PageType: "module", FocusTopics: []string{"入口流程", "核心函数与类", "模块间依赖"}},
		{Slug: "data-and-api-flow", ParentSlug: "overview", Title: "接口链路与数据流设计", PageType: "architecture", FocusTopics: []string{"请求调用时序图", "状态与数据流转", "关键安全边界"}},
	}
	allTitles := []string{plan[0].Title, plan[1].Title, plan[2].Title}

	res := &WikiGenerateResult{SpaceID: sp.ID, SourceType: "code", ModeUsed: modeUsed}
	var cwg sync.WaitGroup
	var cmu sync.Mutex
	csem := make(chan struct{}, 3)
	for idx, pp := range plan {
		cwg.Add(1)
		csem <- struct{}{}
		go func(idx int, pp plannedWikiPage) {
			defer cwg.Done()
			defer func() { <-csem }()
			var contentMD string
			if hasLLM {
				diagKind := "flowchart TD"
				if pp.Slug == "data-and-api-flow" {
					diagKind = "sequenceDiagram"
				}
				sysPrompt := fmt.Sprintf("你是 DeepWiki-Open / 顶级架构师。请严格基于下面给出的私有代码仓目录树、Semble 语义代码检索命中和带行号源码摘录，撰写私有 DeepWiki 页面《%s》。\n"+
					"硬性要求：\n"+
					"1. 严禁虚构不存在的文件或函数，必须标注精确的源码位置（如 `path/to/file.go:L12`）。\n"+
					"2. 必须包含 1 张合法的 Mermaid 架构图/时序图（使用 ```mermaid 代码块，建议 %s，所有含中文或括号的节点标签加双引号，避免语法错误）。\n"+
					"3. 使用下方完整双向链接关联同空间其他页面（严禁拆分或自造标题）：%s。\n"+
					"4. 直接输出中文 Markdown（以 # %s 开头），专业、结构清晰、可直接用于研发新人入职。",
					pp.Title, diagKind, formatWikiTitleHints(allTitles, pp.Title), pp.Title)

				wCtx, cancel := context.WithTimeout(ctx, 110*time.Second)
				wResp, wErr := cm.Generate(wCtx, []*schema.Message{
					schema.SystemMessage(sysPrompt),
					schema.UserMessage(fmt.Sprintf("本页聚焦主题：%v\n\n%s", pp.FocusTopics, codeCorpus.String())),
				})
				cancel()
				if wErr == nil && wResp != nil && strings.TrimSpace(wResp.Content) != "" {
					contentMD = strings.TrimSpace(wResp.Content)
				}
			}

			if contentMD == "" {
				var sb strings.Builder
				fmt.Fprintf(&sb, "# %s\n\n", pp.Title)
				fmt.Fprintf(&sb, "由 CorpDock 私有代码仓 DeepWiki 引擎分析生成（共扫描 **%d** 个源码文件）。\n\n", len(digests))
				if idx == 0 {
					fmt.Fprintf(&sb, "## 关联文档\n- [[%s]]\n- [[%s]]\n\n## 仓库模块图\n\n```mermaid\nflowchart TD\n  A[\"%s 源码仓库\"] --> B[\"Semble 离线代码索引\"]\n  B --> C[\"核心模块解析\"]\n  B --> D[\"接口与数据流分析\"]\n```\n\n## 目录清单\n%s\n",
						allTitles[1], allTitles[2], sp.CodeRepoName, treeText)
				} else {
					fmt.Fprintf(&sb, "返回总览：[[%s]]\n\n## 扫描到的关键源码文件\n%s\n", allTitles[0], treeText)
				}
				contentMD = sb.String()
			}

			contentMD = NormalizeGeneratedWikiLinks(contentMD, allTitles, pp.Title)
			summary := extractFirstSummaryLine(contentMD, pp.Title)
			action, mc, err := w.upsertGeneratedPage(ctx, sp.ID, pp.Slug, pp.ParentSlug, pp.Title, pp.PageType, summary, contentMD, refs, (idx+1)*10, force)
			if err != nil {
				return
			}
			cmu.Lock()
			res.MermaidTotal += mc
			switch action {
			case "created":
				res.PagesCreated++
			case "updated":
				res.PagesUpdated++
			case "skipped":
				res.PagesSkipped++
			}
			cmu.Unlock()
		}(idx, pp)
	}
	cwg.Wait()

	codeSlugs := make([]string, 0, len(plan))
	for _, pp := range plan {
		if sl := makeWikiSlug(pp.Slug); sl != "" {
			codeSlugs = append(codeSlugs, sl)
		}
	}
	if len(codeSlugs) > 0 {
		_, _ = w.store.Pool.Exec(ctx, `
			DELETE FROM wiki_pages
			WHERE space_id=$1 AND is_human_edited=FALSE AND NOT (slug = ANY($2::text[]))
		`, sp.ID, codeSlugs)
	}

	res.Note = fmt.Sprintf("私有代码仓 DeepWiki 生成完成（%s · 扫描 %d 个源码文件）：新建 %d 页、更新 %d 页、含 %d 张 Mermaid 架构图",
		modeUsed, len(digests), res.PagesCreated, res.PagesUpdated, res.MermaidTotal)
	return res, nil
}

func (w *WikiEngine) upsertGeneratedPage(
	ctx context.Context,
	spaceID, slug, parentSlug, title, pageType, summary, contentMD string,
	refs []WikiSourceRef,
	sortOrder int,
	force bool,
) (action string, mermaidCount int, err error) {
	outbound := ExtractWikiLinks(contentMD)
	mermaidCount = CountMermaidBlocks(contentMD)
	refsJSON, _ := json.Marshal(refs)
	if len(refsJSON) == 0 || string(refsJSON) == "null" {
		refsJSON = []byte("[]")
	}

	var existingID, oldTitle, oldSum, oldMD, oldSrc, oldEd string
	var oldRev int
	var isHuman bool
	qErr := w.store.Pool.QueryRow(ctx, `
		SELECT id, title, summary, content_md, is_human_edited, last_edit_source, last_editor, revision
		FROM wiki_pages WHERE space_id=$1 AND slug=$2
	`, spaceID, slug).Scan(&existingID, &oldTitle, &oldSum, &oldMD, &isHuman, &oldSrc, &oldEd, &oldRev)

	if qErr == nil && existingID != "" {
		// WeKnora-style human edit protection lock!
		if isHuman && !force {
			return "skipped", CountMermaidBlocks(oldMD), nil
		}
		// Snapshot previous revision before updating
		_, _ = w.store.Pool.Exec(ctx, `
			INSERT INTO wiki_revisions (id, page_id, space_id, revision, title, summary, content_md, edit_source, editor)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
			ON CONFLICT (page_id, revision) DO NOTHING
		`, "wrev-"+uuid.NewString()[:8], existingID, spaceID, oldRev, oldTitle, oldSum, oldMD, oldSrc, oldEd)

		_, err = w.store.Pool.Exec(ctx, `
			UPDATE wiki_pages
			SET parent_slug=$3, title=$4, page_type=$5, summary=$6, content_md=$7,
			    mermaid_count=$8, source_refs=$9::jsonb, outbound_links=$10,
			    is_human_edited=FALSE, last_edit_source='pipeline', last_editor='CorpDock Wiki Engine',
			    revision=revision+1, sort_order=$11, updated_at=NOW()
			WHERE id=$1 AND space_id=$2
		`, existingID, spaceID, parentSlug, title, pageType, summary, contentMD, mermaidCount, string(refsJSON), nonNilStrings(outbound), sortOrder)
		return "updated", mermaidCount, err
	}

	newID := "wp-" + uuid.NewString()[:8]
	_, err = w.store.Pool.Exec(ctx, `
		INSERT INTO wiki_pages (id, space_id, slug, parent_slug, title, page_type, summary, content_md, mermaid_count, source_refs, outbound_links, is_human_edited, last_edit_source, last_editor, revision, sort_order)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,FALSE,'pipeline','CorpDock Wiki Engine',1,$12)
	`, newID, spaceID, slug, parentSlug, title, pageType, summary, contentMD, mermaidCount, string(refsJSON), nonNilStrings(outbound), sortOrder)
	return "created", mermaidCount, err
}

// SavePageEdit snapshots the prior version into wiki_revisions and persists a human or agent edit with human-lock protection.
func (w *WikiEngine) SavePageEdit(ctx context.Context, spaceID, pageID, title, summary, contentMD, editSource, editor string) (*WikiPage, error) {
	var oldTitle, oldSum, oldMD, oldSrc, oldEd string
	var oldRev int
	err := w.store.Pool.QueryRow(ctx, `
		SELECT title, summary, content_md, last_edit_source, last_editor, revision
		FROM wiki_pages WHERE id=$1 AND space_id=$2
	`, pageID, spaceID).Scan(&oldTitle, &oldSum, &oldMD, &oldSrc, &oldEd, &oldRev)
	if err != nil {
		return nil, fmt.Errorf("Wiki 页面不存在")
	}

	_, _ = w.store.Pool.Exec(ctx, `
		INSERT INTO wiki_revisions (id, page_id, space_id, revision, title, summary, content_md, edit_source, editor)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		ON CONFLICT (page_id, revision) DO NOTHING
	`, "wrev-"+uuid.NewString()[:8], pageID, spaceID, oldRev, oldTitle, oldSum, oldMD, oldSrc, oldEd)

	if strings.TrimSpace(title) == "" {
		title = oldTitle
	}
	if strings.TrimSpace(summary) == "" {
		summary = extractFirstSummaryLine(contentMD, title)
	}
	if editSource == "" {
		editSource = "user"
	}
	if editor == "" {
		editor = "Leo (企业超管)"
	}
	outbound := ExtractWikiLinks(contentMD)
	mc := CountMermaidBlocks(contentMD)
	isHuman := editSource == "user"

	_, err = w.store.Pool.Exec(ctx, `
		UPDATE wiki_pages
		SET title=$3, summary=$4, content_md=$5, mermaid_count=$6, outbound_links=$7,
		    is_human_edited=$8, last_edit_source=$9, last_editor=$10, revision=revision+1, updated_at=NOW()
		WHERE id=$1 AND space_id=$2
	`, pageID, spaceID, title, summary, contentMD, mc, nonNilStrings(outbound), isHuman, editSource, editor)
	if err != nil {
		return nil, err
	}
	go func(sid string) {
		sCtx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		_, _ = w.SyncSpaceToLinkedKB(sCtx, sid)
	}(spaceID)
	return w.GetPage(ctx, spaceID, pageID)
}

// RestorePageRevision reverts a Wiki page to a chosen historical revision by creating a new incremented revision (edit_source='revert').
func (w *WikiEngine) RestorePageRevision(ctx context.Context, spaceID, pageID string, targetRevision int, editor string) (*WikiPage, error) {
	var rTitle, rSum, rMD string
	err := w.store.Pool.QueryRow(ctx, `
		SELECT title, summary, content_md FROM wiki_revisions
		WHERE page_id=$1 AND space_id=$2 AND revision=$3
	`, pageID, spaceID, targetRevision).Scan(&rTitle, &rSum, &rMD)
	if err != nil {
		return nil, fmt.Errorf("未找到历史版本 v%d", targetRevision)
	}
	return w.SavePageEdit(ctx, spaceID, pageID, rTitle, rSum, rMD, "revert", editor)
}

func (w *WikiEngine) ListPages(ctx context.Context, spaceID string) ([]WikiPage, error) {
	rows, err := w.store.Pool.Query(ctx, `
		SELECT id, space_id, slug, parent_slug, title, page_type, summary, content_md,
		       mermaid_count, COALESCE(source_refs,'[]'::jsonb), COALESCE(outbound_links,'{}'),
		       is_human_edited, last_edit_source, last_editor, revision, sort_order, created_at, updated_at
		FROM wiki_pages WHERE space_id=$1
		ORDER BY sort_order ASC, title ASC
	`, spaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	pages := make([]WikiPage, 0)
	for rows.Next() {
		var p WikiPage
		var refsRaw json.RawMessage
		if rows.Scan(&p.ID, &p.SpaceID, &p.Slug, &p.ParentSlug, &p.Title, &p.PageType, &p.Summary, &p.ContentMD,
			&p.MermaidCount, &refsRaw, &p.OutboundLinks, &p.IsHumanEdited, &p.LastEditSource, &p.LastEditor,
			&p.Revision, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt) == nil {
			_ = json.Unmarshal(refsRaw, &p.SourceRefs)
			if p.SourceRefs == nil {
				p.SourceRefs = []WikiSourceRef{}
			}
			p.OutboundLinks = nonNilStrings(p.OutboundLinks)
			pages = append(pages, p)
		}
	}
	blMap := ComputeBacklinks(pages)
	for i := range pages {
		pages[i].Backlinks = blMap[pages[i].ID]
		if pages[i].Backlinks == nil {
			pages[i].Backlinks = []WikiBacklink{}
		}
	}
	return pages, nil
}

func (w *WikiEngine) GetPage(ctx context.Context, spaceID, pageID string) (*WikiPage, error) {
	pages, err := w.ListPages(ctx, spaceID)
	if err != nil {
		return nil, err
	}
	for i := range pages {
		if pages[i].ID == pageID || pages[i].Slug == pageID {
			return &pages[i], nil
		}
	}
	return nil, fmt.Errorf("wiki page not found")
}

// GetPageScoped enforces department RBAC (wiki_spaces.allowed_dept_ids && userDeptIDs)
// before reading a Living Wiki page inside Agent tool calls (prevents cross-department IDOR).
func (w *WikiEngine) GetPageScoped(ctx context.Context, spaceID, pageID string, userDeptIDs []string) (*WikiPage, error) {
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}
	var allowed bool
	if err := w.store.Pool.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM wiki_spaces WHERE id = $1 AND allowed_dept_ids && $2::text[])
	`, strings.TrimSpace(spaceID), userDeptIDs).Scan(&allowed); err != nil || !allowed {
		return nil, fmt.Errorf("wiki page not found or access denied for current department")
	}
	return w.GetPage(ctx, spaceID, pageID)
}

// SearchWikiScoped lets Eino Agents search Living Wiki pages respecting department RBAC.
func (w *WikiEngine) SearchWikiScoped(ctx context.Context, query string, userDeptIDs []string, limit int) ([]WikiPage, error) {
	if limit <= 0 {
		limit = 5
	}
	if len(userDeptIDs) == 0 {
		userDeptIDs = []string{"dept-root"}
	}
	rows, err := w.store.Pool.Query(ctx, `
		SELECT p.id, p.space_id, p.slug, p.parent_slug, p.title, p.page_type, p.summary, p.content_md,
		       p.mermaid_count, COALESCE(p.outbound_links,'{}'), p.revision, p.updated_at
		FROM wiki_pages p
		JOIN wiki_spaces s ON s.id = p.space_id
		WHERE s.allowed_dept_ids && $1::text[]
		  AND ($2 = '' OR p.title ILIKE '%' || $2 || '%' OR p.content_md ILIKE '%' || $2 || '%' OR COALESCE(word_similarity($2, p.title || ' ' || p.content_md), 0) > 0.15)
		ORDER BY (CASE WHEN p.title ILIKE '%' || $2 || '%' THEN 1 ELSE 0 END) DESC,
		         COALESCE(word_similarity($2, p.title || ' ' || p.content_md), 0) DESC,
		         p.updated_at DESC
		LIMIT $3
	`, userDeptIDs, strings.TrimSpace(query), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]WikiPage, 0)
	for rows.Next() {
		var p WikiPage
		if rows.Scan(&p.ID, &p.SpaceID, &p.Slug, &p.ParentSlug, &p.Title, &p.PageType, &p.Summary, &p.ContentMD,
			&p.MermaidCount, &p.OutboundLinks, &p.Revision, &p.UpdatedAt) == nil {
			out = append(out, p)
		}
	}
	return out, nil
}

// SyncWikiToKB publishes every Wiki page into the selected Knowledge Base for Agent hybrid RAG retrieval.
func (w *WikiEngine) SyncWikiToKB(ctx context.Context, spaceID, targetKBID string) (int, error) {
	pages, err := w.ListPages(ctx, spaceID)
	if err != nil {
		return 0, err
	}
	if len(pages) == 0 {
		return 0, fmt.Errorf("当前 Wiki 空间尚无页面")
	}
	var depts []string
	_ = w.store.Pool.QueryRow(ctx, `SELECT allowed_dept_ids FROM knowledge_bases WHERE id=$1`, targetKBID).Scan(&depts)

	synced := 0
	for _, p := range pages {
		docID := "doc-wiki-" + sanitizeID(spaceID) + "-" + sanitizeID(p.Slug)
		if len(docID) > 60 {
			docID = docID[:60]
		}
		fn := fmt.Sprintf("[Wiki] %s.md", p.Title)
		_, err := w.store.Pool.Exec(ctx, `
			INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, status, doc_type, tags, summary)
			VALUES ($1,$2,$3,$4,'wiki-sync','indexing','document',ARRAY['wiki'],$5)
			ON CONFLICT (id) DO UPDATE SET filename=$3, raw_markdown=$4, summary=$5, status='indexing'
		`, docID, targetKBID, fn, p.ContentMD, p.Summary)
		if err != nil {
			continue
		}
		if err := w.knowledge.IndexMarkdown(ctx, targetKBID, docID, p.ContentMD, depts); err == nil {
			synced++
		}
	}
	return synced, nil
}

func extractFirstSummaryLine(md, fallback string) string {
	inFence := false
	for _, line := range strings.Split(md, "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "```") {
			inFence = !inFence
			continue
		}
		if inFence || t == "" || strings.HasPrefix(t, "#") || strings.HasPrefix(t, ">") {
			continue
		}
		r := []rune(t)
		if len(r) > 120 {
			return string(r[:120]) + "..."
		}
		return t
	}
	return fallback
}
