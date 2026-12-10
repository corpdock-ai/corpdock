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
