package drivers

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestRunHubSteerLifecycleAndConcurrency(t *testing.T) {
	hub := NewRunHub()

	// No active run -> PushSteer must reject cleanly
	if n, ok := hub.PushSteer("sess-none", "改成表格输出"); ok || n != 0 {
		t.Fatalf("expected PushSteer on inactive session to return (0, false), got (%d, %v)", n, ok)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	src := make(chan core.AgentEvent, 8)
	hub.Start("sess-steer-1", cancel, src)

	if n, ok := hub.PushSteer("sess-steer-1", "   "); ok || n != 0 {
		t.Fatalf("expected blank steer rejected, got (%d, %v)", n, ok)
	}

	// Concurrent PushSteer + DrainSteers under -race
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			hub.PushSteer("sess-steer-1", "聚焦华东区数据")
		}()
	}
	wg.Wait()

	st := hub.Status("sess-steer-1")
	if !st.Running || st.PendingSteers != 8 {
		t.Fatalf("expected Running=true and PendingSteers=8, got %+v", st)
	}

	drained := hub.DrainSteers("sess-steer-1")
	if len(drained) != 8 {
		t.Fatalf("expected 8 drained steers, got %d", len(drained))
	}
	if second := hub.DrainSteers("sess-steer-1"); len(second) != 0 {
		t.Fatalf("expected second drain empty, got %d", len(second))
	}

	// Queue cap (12) keeps latest instructions cleanly
	for i := 1; i <= 15; i++ {
		hub.PushSteer("sess-steer-1", "msg")
	}
	capped := hub.DrainSteers("sess-steer-1")
	if len(capped) != 12 {
		t.Fatalf("expected steer queue capped at 12, got %d", len(capped))
	}

	// Finish run -> subsequent PushSteer must return false
	close(src)
	_ = ctx
	time.Sleep(30 * time.Millisecond)
	if _, ok := hub.PushSteer("sess-steer-1", "too late"); ok {
		t.Fatalf("expected PushSteer on finished run to return false")
	}
}

func TestRewriteWikiLinks(t *testing.T) {
	src := strings.Join([]string{
		"请先阅读 [[travel-policy]] 和 [[travel-policy|差旅规范]]。",
		"旧标题引用：[[2026差旅标准]] 以及 [[2026差旅标准|查看详情]]。",
		"无关链接保持不变：[[procurement-flow]] 与 [[报销审批链|审批]]。",
	}, "\n")

	out, count := RewriteWikiLinks(src, "travel-policy", "travel-2026-v2", "2026差旅标准", "2026差旅新规")
	if count != 4 {
		t.Fatalf("expected 4 rewritten links, got %d\nout=%s", count, out)
	}
	for _, want := range []string{
		"[[travel-2026-v2]]",
		"[[travel-2026-v2|差旅规范]]",
		"[[2026差旅新规]]",
		"[[2026差旅新规|查看详情]]",
		"[[procurement-flow]]",
		"[[报销审批链|审批]]",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("expected rewritten markdown to contain %q, got:\n%s", want, out)
		}
	}
}

func TestIsReadableTextArtifactAndSliceLines(t *testing.T) {
	readable := []struct{ fn, mt string }{
		{"report.md", "text/markdown"},
		{"Q4.html", "text/html"},
		{"orders.csv", "application/octet-stream"},
		{"metrics.json", "application/json"},
		{"script.py", ""},
	}
	for _, tc := range readable {
		if !IsReadableTextArtifact(tc.fn, tc.mt) {
			t.Fatalf("expected (%s, %s) to be readable text", tc.fn, tc.mt)
		}
	}
	binary := []struct{ fn, mt string }{
		{"Q4_sales.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
		{"chart.png", "image/png"},
		{"contract.pdf", "application/pdf"},
		{"archive.zip", "application/zip"},
	}
	for _, tc := range binary {
		if IsReadableTextArtifact(tc.fn, tc.mt) {
			t.Fatalf("expected (%s, %s) to be treated as binary", tc.fn, tc.mt)
		}
	}

	txt := "line1\r\nline2\r\nline3\r\nline4\r\nline5"
	win, s, e, total := SliceLinesWindow(txt, 2, 2)
	if s != 2 || e != 3 || total != 5 {
		t.Fatalf("unexpected slice bounds: start=%d end=%d total=%d", s, e, total)
	}
	if !strings.Contains(win, "   2 | line2") || !strings.Contains(win, "   3 | line3") || strings.Contains(win, "line4") {
		t.Fatalf("unexpected sliced text:\n%s", win)
	}
}

func TestRightPathToolsCatalog32Unique(t *testing.T) {
	cat := RightPathToolsCatalog()
	if len(cat) != 36 {
		t.Fatalf("expected 36 built-in right-path tools, got %d", len(cat))
	}
	seen := map[string]bool{}
	for _, spec := range cat {
		if seen[spec.ID] {
			t.Fatalf("duplicate tool ID in catalog: %s", spec.ID)
		}
		seen[spec.ID] = true
	}
	for _, required := range []string{"database_query", "data_schema", "read_artifact", "read_chat_attachment", "wiki_rename_page", "data_analysis", "ask_user", "delegate_subagent"} {
		if !seen[required] {
			t.Fatalf("expected tool %q in RightPathToolsCatalog", required)
		}
	}
}
