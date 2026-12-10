package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParseLLMGraphJSONAndDeduplicate(t *testing.T) {
	raw := "```json\n" + `{
		"entities": [
			{"name": "差旅住宿标准", "entity_type": "额度", "description": "一线城市 550元/晚", "aliases": ["酒店报销标准"]},
			{"name": "财务主管", "entity_type": "person", "description": "负责2000元以上报销复核", "aliases": []}
		],
		"relations": [
			{"source": "差旅住宿标准", "relation": "超2000元需复核", "target": "财务主管", "evidence": "2000元及以上需财务主管复核", "weight": 1.5}
		]
	}` + "\n```"

	ents, rels, err := ParseLLMGraphJSON("kb-1", "doc-1", raw, []string{"chk-1"})
	if err != nil {
		t.Fatalf("ParseLLMGraphJSON failed: %v", err)
	}
	if len(ents) != 2 || len(rels) != 1 {
		t.Fatalf("expected 2 entities & 1 relation, got %d / %d", len(ents), len(rels))
	}

	// Merge alias duplicate from second batch
	ents2 := append(ents, KGEntityV11{
		ID: "ent-dup", KBID: "kb-1", DocID: "doc-2", Name: "酒店报销标准", EntityType: "quota",
		Description: "一线城市（北上广深）住宿标准上限 550 元/晚，二线 400 元/晚", Weight: 1.0,
	})
	rels2 := append(rels, KGRelationV11{
		ID: "rel-dup", KBID: "kb-1", SourceEntity: "酒店报销标准", Relation: "归属于", TargetEntity: "总经理",
	})
	mEnts, mRels := deduplicateGraph(ents2, rels2)
	if len(mEnts) != 2 {
		t.Fatalf("expected alias deduplication to merge into 2 canonical entities, got %d", len(mEnts))
	}
	foundCanon := false
	for _, r := range mRels {
		if r.Relation == "归属于" && r.SourceEntity == "差旅住宿标准" {
			foundCanon = true
		}
	}
	if !foundCanon {
		t.Fatalf("expected relation source alias to rewrite to canonical name: %+v", mRels)
	}
}

func TestLightRAGClientMockServer(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			_, _ = w.Write([]byte(`{"status":"healthy"}`))
		case "/documents/text":
			_, _ = w.Write([]byte(`{"status":"success"}`))
		case "/query":
			_ = json.NewEncoder(w).Encode(map[string]any{"response": "LightRAG 混合图谱检索结果：一线城市上限 550 元/晚。"})
		case "/graphs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"nodes": []map[string]any{
					{"id": "差旅制度", "labels": []string{"policy"}, "properties": map[string]any{"entity_type": "policy", "description": "2026差旅制度"}},
					{"id": "财务部", "labels": []string{"department"}, "properties": map[string]any{"entity_type": "department", "description": "审核报销"}},
				},
				"edges": []map[string]any{
					{"id": "e1", "source": "差旅制度", "target": "财务部", "type": "审批归口", "properties": map[string]any{"description": "由财务部负责复核"}},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	cli := NewLightRAGClient(ts.URL, "test-key")
	ctx := context.Background()
	if _, err := cli.HealthCheck(ctx); err != nil {
		t.Fatalf("health check failed: %v", err)
	}
	if err := cli.InsertText(ctx, "hello", "doc"); err != nil {
		t.Fatalf("insert failed: %v", err)
	}
	ans, err := cli.Query(ctx, "北京住宿标准", "hybrid")
	if err != nil || ans == "" {
		t.Fatalf("query failed: %v %q", err, ans)
	}
	ents, rels, err := cli.FetchGraphSnapshot(ctx, "kb-1", "*", 2, 100)
	if err != nil || len(ents) != 2 || len(rels) != 1 {
		t.Fatalf("fetch graph snapshot failed: err=%v ents=%d rels=%d", err, len(ents), len(rels))
	}
}
