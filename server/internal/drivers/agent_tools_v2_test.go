package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestWebSearchProvidersAndFetchSSRFGuard(t *testing.T) {
	// 1. SSRF guard must block private/metadata targets on web_fetch
	if _, _, _, _, err := FetchWebPageMarkdown(context.Background(), "http://169.254.169.254/latest/meta-data/", 0, 2000); err == nil {
		t.Fatalf("expected SSRF block on AWS metadata endpoint")
	}
	if _, _, _, _, err := FetchWebPageMarkdown(context.Background(), "http://127.0.0.1:8080/api/v1/health", 0, 2000); err == nil {
		t.Fatalf("expected SSRF block on localhost")
	}

	// 2. Mock Tavily & Bocha search parser
	tavilySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"results": []map[string]any{
				{"title": "CorpDock Enterprise", "url": "https://github.com/corpdock-ai/corpdock", "content": "Open source AI Agent platform"},
			},
		})
	}))
	defer tavilySrv.Close()
	items, err := searchTavily(context.Background(), tavilySrv.URL, "test-key", "corpdock", 3)
	if err != nil || len(items) != 1 || items[0].Title != "CorpDock Enterprise" {
		t.Fatalf("searchTavily failed: items=%+v err=%v", items, err)
	}

	bochaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": map[string]any{
				"webPages": map[string]any{
					"value": []map[string]any{
						{"name": "腾讯 WeKnora 架构", "url": "https://github.com/Tencent/WeKnora", "summary": "开源企业知识库"},
					},
				},
			},
		})
	}))
	defer bochaSrv.Close()
	bItems, err := searchBocha(context.Background(), bochaSrv.URL, "test-key", "weknora", 3)
	if err != nil || len(bItems) != 1 || !strings.Contains(bItems[0].Title, "WeKnora") {
		t.Fatalf("searchBocha failed: items=%+v err=%v", bItems, err)
	}

	// 3. Verify todo_write right-path tool formatting
	eng := &EinoAgentEngine{}
	out, meta, handled := eng.executeRightPathToolV2(context.Background(), core.RunRequest{}, loadedAgent{}, []string{"dept-root"}, "todo_write", map[string]any{
		"todos": `[{"title":"查差旅制度","status":"done"},{"title":"核对审批链","status":"in_progress"}]`,
	})
	if !handled || meta["ok"] != true || !strings.Contains(out, "[x] 查差旅制度") || !strings.Contains(out, "[>] 核对审批链") {
		t.Fatalf("unexpected todo_write output: handled=%v meta=%+v out=%s", handled, meta, out)
	}
}

func TestRightPathToolsCatalogAndWhitelist(t *testing.T) {
	cat := RightPathToolsCatalog()
	if len(cat) < 22 {
		t.Fatalf("expected >= 22 right-path tools in catalog, got %d", len(cat))
	}
	// Empty EnabledTools means allow all (backward compatible)
	if !IsToolAllowed(loadedAgent{}, "web_search") || !IsToolAllowed(loadedAgent{}, "data_analysis") {
		t.Fatalf("empty whitelist must allow all tools")
	}
	// Restricted agent must allow only whitelisted tools
	restricted := loadedAgent{EnabledTools: []string{"kb_search", "kb_grep_chunks"}}
	if !IsToolAllowed(restricted, "kb_search") || IsToolAllowed(restricted, "sandbox_bash") || IsToolAllowed(restricted, "web_search") {
		t.Fatalf("whitelist check failed for restricted agent")
	}
	// Defense-in-depth in executeTool must block unauthorized built-in tools
	eng := &EinoAgentEngine{}
	out, meta := eng.executeTool(context.Background(), core.RunRequest{}, restricted, loadedModel{}, nil, []string{"dept-root"}, "sandbox_bash", `{"command":"id"}`, nil)
	if meta["blocked_by_policy"] != true || !strings.Contains(out, "安全策略拦截") {
		t.Fatalf("expected policy block on disabled tool, got meta=%+v out=%s", meta, out)
	}
}

func TestChatAttachmentHelpersAndToolCatalog(t *testing.T) {
	if got := displayParsedAttachmentName("chat-attachments/sess-1/a1b2c3_2026_Q4_Budget.xlsx.parsed.md"); got != "2026_Q4_Budget.xlsx" {
		t.Fatalf("unexpected display name: %q", got)
	}
	doc := "第一行标题\n第二行简介\n第三行关键指标：违约金比例为 15.5%\n第四行补充说明\n第五行结束"
	snips := searchAttachmentSnippets(doc, "违约金", 3)
	if len(snips) != 1 || !strings.Contains(snips[0], "15.5%") {
		t.Fatalf("unexpected snippets: %+v", snips)
	}
	found := false
	for _, item := range RightPathToolsCatalog() {
		if item.ID == "read_chat_attachment" && item.Risk == "read" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("read_chat_attachment missing from RightPathToolsCatalog")
	}
}
