package drivers

import (
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestAdaptiveChunkerParentChildAndTablePreservation(t *testing.T) {
	ch := NewAdaptiveChunker()
	md := `# 2026 企业采购与报销制度

## 1. 住宿与餐补标准
一线城市（北上广深）住宿标准上限 550 元/晚；新一线及二线城市上限 400 元/晚。高铁限二等座，飞机限经济舱。出差餐补统一按 100 元/天随单发放。

## 2. 设备采购限额对照表
| 采购类别 | 审批人 | 单台限额 | 备注 |
| --- | --- | --- | --- |
| 办公笔记本 | IT主管+财务 | 12000元 | 满3年更换 |
| 研发工作站 | CTO+财务 | 24000元 | 需性能评估 |
| 显示器 | 部门主管 | 2500元 | 27寸4K以内 |
| 会议投屏器 | 行政主管 | 1800元 | 统一采购 |
| 机械键盘 | 部门主管 | 600元 | 每2年一次 |
`

	// 1. Test Parent-Child hierarchical chunking
	units := ch.Split(md, core.ChunkingOptions{
		Strategy:            "auto",
		EnableParentChild:   true,
		ParentChunkSize:     1200,
		ChildChunkSize:      180,
		ChunkOverlap:        30,
		PreserveTables:      true,
		EnableContextPrefix: true,
		DocTitle:            "2026制度.docx",
	})
	parents, children := 0, 0
	for _, u := range units {
		if u.ChunkType == "parent" {
			parents++
			if u.ParentIndex != -1 {
				t.Fatalf("parent chunk should have ParentIndex=-1, got %d", u.ParentIndex)
			}
			if !strings.Contains(u.ContextHeader, "2026制度.docx") {
				t.Fatalf("expected contextual header with doc title, got %q", u.ContextHeader)
			}
		} else if u.ChunkType == "child" {
			children++
			if u.ParentIndex < 0 || u.ParentIndex >= len(units) || units[u.ParentIndex].ChunkType != "parent" {
				t.Fatalf("child chunk has invalid ParentIndex=%d", u.ParentIndex)
			}
		}
	}
	if parents < 2 || children < 3 {
		t.Fatalf("expected >=2 parents and >=3 children, got parents=%d children=%d", parents, children)
	}

	// 2. Test oversized Markdown table split repeats header row on every slice
	tableSplits := splitLargeTable(`| 列A | 列B |
| --- | --- |
| 行1数据内容很长很长很长 | 审批通过 |
| 行2数据内容很长很长很长 | 审批通过 |
| 行3数据内容很长很长很长 | 待复核 |
| 行4数据内容很长很长很长 | 已归档 |`, 75)
	if len(tableSplits) < 2 {
		t.Fatalf("expected table split into >=2 chunks, got %d", len(tableSplits))
	}
	for i, s := range tableSplits {
		if !strings.HasPrefix(s, "| 列A | 列B |") {
			t.Fatalf("table slice %d lost header row: %q", i, s)
		}
	}
}

func TestAdaptiveChunker_NoOrphanHeadings_SubHeader_CodeFences_WordBoundaries(t *testing.T) {
	ch := NewAdaptiveChunker()

	// 1. Compact table + footnote must not emit orphan heading-only chunks and stays unified
	compactMD := `# Financial Report #60: Note 3 Balance Sheet

## Financial Statement Table

| December 31, | | |
| --- | --- | --- |
| | 2019 | 2018 |
| Prepaid expenses | $2,303 | $1,780 |
| Other current assets | 193 | 167 |

## Notes & Narrative Disclosures

Prepaid expenses and other consist of the following (in thousands).`

	units := ch.Split(compactMD, core.ChunkingOptions{
		Strategy:       "auto",
		ChunkSize:      600,
		ChunkOverlap:   100,
		PreserveTables: true,
		Separators:     []string{"\n\n", "\n", "。", "！", "？"}, // legacy Chinese-only separators
	})
	if len(units) != 1 {
		t.Fatalf("expected compact 440-char table+note report to coalesce into 1 unified chunk, got %d: %+v", len(units), units)
	}
	if !strings.Contains(units[0].Content, "$2,303") || !strings.Contains(units[0].Content, "in thousands") {
		t.Fatalf("expected unified chunk to contain both table values and unit footnote: %q", units[0].Content)
	}

	// 2. Multi-row financial table sub-header preserved across split chunks
	tallFinancialTable := `| | | As of February 28, 2019 | |
| --- | --- | --- | --- |
| | As Reported | Adjustment | Without ASC 606 |
| Cash and cash equivalents | $120 | $0 | $120 |
| Accounts receivable, net | $450 | $15 | $465 |
| Deferred income tax assets | $89 | $12 | $101 |
| Long-term deferred revenue | $310 | $(45) | $265 |
| Accumulated deficit | $(2,227) | $1,689 | $(538) |`

	tSplits := splitLargeTable(tallFinancialTable, 260)
	if len(tSplits) < 2 {
		t.Fatalf("expected tall financial table to split into >=2 chunks, got %d", len(tSplits))
	}
	for i, sp := range tSplits {
		if !strings.Contains(sp, "| | As Reported | Adjustment | Without ASC 606 |") {
			t.Fatalf("financial table split %d dropped sub-header row:\n%s", i, sp)
		}
	}

	// 3. Long English prose with legacy Chinese-only separators must NEVER chop mid-word
	longEnglish := strings.Repeat("The Company adopted ASC 606 revenue recognition standards on the consolidated balance sheet. ", 12)
	engUnits := ch.Split(longEnglish, core.ChunkingOptions{
		Strategy:   "heuristic",
		ChunkSize:  300,
		Separators: []string{"\n\n", "\n", "。"},
	})
	if len(engUnits) < 2 {
		t.Fatalf("expected >=2 English chunks, got %d", len(engUnits))
	}
	for i, u := range engUnits {
		if strings.HasPrefix(u.Content, "d ") || strings.HasPrefix(u.Content, "pects") || strings.HasSuffix(u.Content, "consolidate") {
			t.Fatalf("chunk %d chopped mid-word: %q", i, u.Content)
		}
	}

	// 4. Oversized fenced code block must close & re-open language fence on every split chunk
	codeLines := []string{"```go"}
	for i := 0; i < 20; i++ {
		codeLines = append(codeLines, "func handlerStep"+string(rune('A'+i))+"(ctx context.Context) error { return nil }")
	}
	codeLines = append(codeLines, "```")
	codeSplits := splitLargeCodeBlock(strings.Join(codeLines, "\n"), 320)
	if len(codeSplits) < 2 {
		t.Fatalf("expected code block to split into >=2 fenced chunks, got %d", len(codeSplits))
	}
	for i, cs := range codeSplits {
		if !strings.HasPrefix(cs, "```go\n") || !strings.HasSuffix(cs, "\n```") {
			t.Fatalf("code split %d broke markdown fence:\n%s", i, cs)
		}
	}

	// 5. LaTeX $$ display-math block must remain intact with balanced $$ across chunks (no mid-equation overlap chop)
	mathDoc := strings.Join([]string{
		"# RAG Method",
		"",
		"In the RAG-Sequence model, the generator produces the output sequence probability for each retrieved document and marginalizes over the top-K latent documents across the full generated sequence.",
		"This formulation lets the retriever select a single document that explains the entire answer cleanly and consistently across every token step.",
		"",
		"$$",
		`p_{\text{RAG-Sequence}}(y|x) \approx \sum_{z \in \text{top-}k(p(\cdot|x))} p_{\eta}(z|x) \prod_{i=1}^{N} p_{\theta}(y_i | x, z, y_{1:i-1})`,
		"$$",
		"",
		"In the RAG-Token model, we draw a different latent document for each target token and marginalize accordingly so the model can synthesize facts from multiple retrieved passages seamlessly.",
		"Concretely, the top K documents are retrieved using the dense retriever, and then the generator produces a distribution for the next output token for each document before marginalizing.",
	}, "\n")
	mathUnits := NewAdaptiveChunker().Split(mathDoc, core.ChunkingOptions{
		Strategy:       "auto",
		ChunkSize:      280,
		ChunkOverlap:   90,
		PreserveTables: true,
	})
	if len(mathUnits) < 2 {
		t.Fatalf("expected >=2 chunks for mathDoc, got %d", len(mathUnits))
	}
	for i, u := range mathUnits {
		if strings.Count(u.Content, "$$")%2 != 0 {
			t.Fatalf("chunk %d has unbalanced LaTeX $$ display math block:\n%s", i, u.Content)
		}
		// Verify no immediate consecutive duplicate line from double-overlap
		ls := strings.Split(u.Content, "\n")
		for j := 1; j < len(ls); j++ {
			if len(strings.TrimSpace(ls[j])) > 30 && strings.TrimSpace(ls[j]) == strings.TrimSpace(ls[j-1]) {
				t.Fatalf("chunk %d has duplicate consecutive line from double-overlap:\n%s", i, u.Content)
			}
		}
	}
}

func TestAdaptiveChunker_LongNestedHeadingsNotOrphaned(t *testing.T) {
	// Nested heading stack totaling >160 runes followed immediately by a full-size paragraph
	// must stay attached to the first body chunk instead of emitting an empty heading-only stub.
	longHeadings := strings.Join([]string{
		"# Enterprise Global Architecture Specification and Multi-Region Compliance Handbook (2026 Edition)",
		"## Chapter 3: Cross-Departmental Knowledge Retrieval, Vector Indexing & Reranker Governance Rules",
		"### Section 3.1: Detailed Production SLA Latency Budgets",
		"",
		strings.Repeat("The hybrid retrieval pipeline combines HNSW dense vector recall with BM25 lexical matching and cross-encoder reranking. ", 5),
	}, "\n")
	units := NewAdaptiveChunker().Split(longHeadings, core.ChunkingOptions{
		Strategy:       "auto",
		ChunkSize:      500,
		ChunkOverlap:   60,
		PreserveTables: true,
	})
	if len(units) == 0 {
		t.Fatalf("expected non-empty chunks")
	}
	for i, u := range units {
		if isHeadingOnlyBlock(u.Content) {
			t.Fatalf("chunk %d should never be an orphan heading-only block:\n%s", i, u.Content)
		}
	}
}
