package drivers

import (
	"testing"

	"github.com/cloudwego/eino/schema"
)

func TestIsSubagentSafeToolReadOnlyAndNonRecursive(t *testing.T) {
	allowed := []string{
		"kb_search", "kb_list_docs", "kb_read_doc", "kb_grep_chunks", "kb_chunk_snippet", "kb_graph_query",
		"wiki_search", "wiki_read_page", "web_search", "web_fetch", "memory_search", "sandbox_read_file",
	}
	for _, name := range allowed {
		if !IsSubagentSafeTool(name) {
			t.Fatalf("expected read-only tool %q to be allowed for subagent", name)
		}
	}

	blocked := []string{
		"delegate_subagent", // strict depth=1 non-recursion
		"sandbox_bash",
		"sandbox_write_file",
		"sandbox_edit_file",
		"wiki_write_page",
		"wiki_replace_text",
		"wiki_rename_page",
		"memory_save",
		"ask_user",
		"mcp_erp_update_price",
	}
	for _, name := range blocked {
		if IsSubagentSafeTool(name) {
			t.Fatalf("dangerous or recursive tool %q must NEVER be allowed for subagent", name)
		}
	}
}

func TestFilterSubagentToolsDropsMutatingAndSelf(t *testing.T) {
	parent := []*schema.ToolInfo{
		{Name: "kb_search"},
		{Name: "sandbox_bash"},
		{Name: "delegate_subagent"},
		{Name: "wiki_read_page"},
		{Name: "wiki_write_page"},
	}
	filtered := filterSubagentTools(parent)
	if len(filtered) != 2 {
		t.Fatalf("expected 2 safe tools, got %d", len(filtered))
	}
	if filtered[0].Name != "kb_search" || filtered[1].Name != "wiki_read_page" {
		t.Fatalf("unexpected filtered tools: %v, %v", filtered[0].Name, filtered[1].Name)
	}
}

func TestParseSubagentArgs(t *testing.T) {
	role, task, maxSteps := parseSubagentArgs(`{"role":"财务核查专家","task":"核对差旅住宿标准","max_steps":3}`)
	if role != "财务核查专家" || task != "核对差旅住宿标准" || maxSteps != 3 {
		t.Fatalf("unexpected parsed args: %q %q %d", role, task, maxSteps)
	}
}
