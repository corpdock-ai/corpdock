package drivers

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestWikiLinkifyBacklinksAndLint(t *testing.T) {
	pages := []WikiPage{
		{
			ID: "p1", Slug: "overview", Title: "总览", PageType: "overview",
			ContentMD: "# 总览\n\n请查看 [[报销制度]] 以及 [[不存在页面]]。\n\n```mermaid\nflowchart LR\n  A[\"开始\"] --> B[\"结束\"]\n```\n",
		},
		{
			ID: "p2", Slug: "reimburse", Title: "报销制度", PageType: "policy",
			ContentMD: "# 报销制度\n\n一线城市住宿上限 550 元/晚，高铁二等座，餐补 100 元/天，单笔超过 2000 元需要财务主管复核与总经理审批，确保企业合规内控完整落地。",
		},
		{
			ID: "p3", Slug: "orphan", Title: "孤立页面", PageType: "concept",
			ContentMD: "短内容",
		},
	}

	links := ExtractWikiLinks(pages[0].ContentMD)
	if len(links) != 2 || links[0] != "报销制度" || links[1] != "不存在页面" {
		t.Fatalf("unexpected extracted links: %+v", links)
	}
	if CountMermaidBlocks(pages[0].ContentMD) != 1 {
		t.Fatalf("expected 1 mermaid block")
	}

	bl := ComputeBacklinks(pages)
	if len(bl["p2"]) != 1 || bl["p2"][0].PageID != "p1" {
		t.Fatalf("expected p1 -> p2 backlink, got %+v", bl)
	}

	rep := EvaluateWikiLint("space-1", pages, "")
	if rep.BrokenLinks != 1 || rep.OrphanPages != 1 || rep.MermaidDiag != 1 {
		t.Fatalf("unexpected lint report: %+v", rep)
	}
	if rep.HealthScore >= 100 {
		t.Fatalf("expected penalized health score, got %d", rep.HealthScore)
	}
}

func TestCodeZipDigestAndWikiExportZip(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string) {
		fw, _ := zw.Create(name)
		_, _ = fw.Write([]byte(content))
	}
	add("cmd/main.go", "package main\nfunc main() { println(\"ok\") }\n")
	add("node_modules/foo/index.js", "ignored")
	add("../evil.go", "ignored")
	_ = zw.Close()

	digests, tree, err := ExtractCodeDigestFromZip(buf.Bytes())
	if err != nil {
		t.Fatalf("ExtractCodeDigestFromZip failed: %v", err)
	}
	if len(digests) != 1 || digests[0].Path != "cmd/main.go" || !strings.Contains(tree, "cmd/main.go") {
		t.Fatalf("expected only cmd/main.go, got %+v", digests)
	}

	expZip, err := BuildWikiExportZip(WikiSpace{Name: "测试空间", Slug: "demo"}, []WikiPage{
		{Slug: "overview", Title: "总览", PageType: "overview", Revision: 2, LastEditSource: "user", ContentMD: "# 总览\n内容"},
	})
	if err != nil || len(expZip) < 50 {
		t.Fatalf("BuildWikiExportZip failed: err=%v len=%d", err, len(expZip))
	}
}

func TestNormalizeGeneratedWikiLinksAndLongGraphQueryTerms(t *testing.T) {
	titles := []string{
		"WeKnora 产品使用全景导航",
		"账号、空间与平台权限策略",
		"知识库创建、模型配置与文档入库指南",
		"知识问答、检索与 API 集成参考",
	}
	raw := "详情见 [[账号、空间与平台权限策略]]，模型步骤参见 [[知识库创建]] 与 [[知识问答]]，另见 [[不存在的页面]] 以及 [[WeKnora 产品使用全景导航]]。"
	norm := NormalizeGeneratedWikiLinks(raw, titles, "WeKnora 产品使用全景导航")
	if !strings.Contains(norm, "[[账号、空间与平台权限策略]]") {
		t.Fatalf("exact link lost: %s", norm)
	}
	if !strings.Contains(norm, "[[知识库创建、模型配置与文档入库指南|知识库创建]]") {
		t.Fatalf("expected partial link auto-resolution, got: %s", norm)
	}
	if !strings.Contains(norm, "[[知识问答、检索与 API 集成参考|知识问答]]") {
		t.Fatalf("expected second partial link auto-resolution, got: %s", norm)
	}
	if strings.Contains(norm, "[[不存在的页面]]") || !strings.Contains(norm, "**不存在的页面**") {
		t.Fatalf("expected phantom link degraded to bold, got: %s", norm)
	}
	links := ExtractWikiLinks(norm)
	if len(links) != 3 {
		t.Fatalf("expected 3 clean resolved links, got %+v", links)
	}

	// Long >40-rune enterprise Chinese query must still extract sliding sub-terms for GraphRAG
	longQ := "请问在企坞 CorpDock 平台里，如果一个企业客户需要部署本地私有化知识库并且结合知识图谱和团队文档进行多跳推理检索，核心能力是怎么设计的？"
	terms := extractQueryTerms(longQ)
	if len(terms) < 10 {
		t.Fatalf("expected >=10 sliding query terms for long Chinese query (>40 runes), got %d: %+v", len(terms), terms)
	}
}
