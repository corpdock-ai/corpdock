package drivers

import "testing"

func TestParseVLMJSONOutput_Resilience(t *testing.T) {
	// 1. Standard JSON
	capText, ocr, ok := parseVLMJSONOutput(`{"caption":"系统架构图","ocr_text":"Gateway -> MCP"}`, "", "smart_vlm_ocr")
	if !ok || capText != "系统架构图" || ocr != "Gateway -> MCP" {
		t.Fatalf("unexpected standard parse: ok=%v cap=%q ocr=%q", ok, capText, ocr)
	}

	// 2. Truncated JSON recovery (e.g., dense table cut off mid-ocr_text)
	trunc := `{"caption":"该图对比了RAG方法技术细节。","ocr_text":"Method\tSource\nCoG\tWiki\nSURGE\tFreeb`
	capText, ocr, ok = parseVLMJSONOutput(trunc, "", "smart_vlm_ocr")
	if !ok || capText != "该图对比了RAG方法技术细节。" || ocr == "" {
		t.Fatalf("expected truncated JSON recovery, got ok=%v cap=%q ocr=%q", ok, capText, ocr)
	}

	// 3. Reject raw CoT prompt-echo from reasoning_content when content is empty
	capText, ocr, ok = parseVLMJSONOutput("", "We need answer strictly JSON no markdown. Need analyze image.", "smart_vlm_ocr")
	if ok {
		t.Fatalf("expected raw CoT prompt echo to be rejected, got cap=%q ocr=%q", capText, ocr)
	}

	// 4. Extract embedded JSON from reasoning_content when present
	capText, ocr, ok = parseVLMJSONOutput("", `Let's inspect the figure carefully. Final JSON: {"caption":"RAG 评估框架表","ocr_text":"RAGAS ARES"}`, "smart_vlm_ocr")
	if !ok || capText != "RAG 评估框架表" || ocr != "RAGAS ARES" {
		t.Fatalf("expected embedded JSON extraction from reasoning_content, got ok=%v cap=%q ocr=%q", ok, capText, ocr)
	}
}
