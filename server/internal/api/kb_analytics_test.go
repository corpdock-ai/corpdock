package api

import "testing"

func TestComputeKBCitationStats(t *testing.T) {
	docs := []kbAnalyticsDoc{
		{ID: "doc-1", Filename: "2026差旅报销制度.md", OwnerName: "财务部", ChunkCount: 12, AgeDays: 40},
		{ID: "doc-2", Filename: "员工手册v3.pdf", OwnerName: "行政部", ChunkCount: 30, AgeDays: 120},
		{ID: "doc-3", Filename: "旧版办公设备申领表.docx", OwnerName: "IT部", ChunkCount: 4, AgeDays: 200},
	}
	evidence := []string{
		"根据《2026差旅报销制度.md》第三章，一线城市住宿标准为 600 元/晚。",
		"kb_search hit doc-1 score=0.92",
		"参考 员工手册v3 关于年假的规定。",
	}

	res := computeKBCitationStats("kb-company", docs, evidence)
	if res.TotalDocs != 3 || res.CitedDocsCount != 2 || res.ZeroHitDocsCount != 1 {
		t.Fatalf("unexpected counts: %+v", res)
	}
	if res.UtilizationPct != 66 {
		t.Fatalf("UtilizationPct = %d, want 66", res.UtilizationPct)
	}
	if len(res.TopCitedDocs) != 2 || res.TopCitedDocs[0].ID != "doc-1" || res.TopCitedDocs[0].Citations30d != 2 {
		t.Fatalf("unexpected TopCitedDocs: %+v", res.TopCitedDocs)
	}
	if len(res.ZeroHitDocs) != 1 || res.ZeroHitDocs[0].ID != "doc-3" {
		t.Fatalf("unexpected ZeroHitDocs: %+v", res.ZeroHitDocs)
	}

	// Empty KB edge case
	empty := computeKBCitationStats("kb-empty", nil, evidence)
	if empty.TotalDocs != 0 || empty.UtilizationPct != 0 || len(empty.TopCitedDocs) != 0 {
		t.Fatalf("unexpected empty analytics: %+v", empty)
	}
}
