package drivers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRAGFlowClientListAndRetrieve(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer ragflow-test-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v1/datasets":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": []map[string]any{
					{"id": "ds-fin-001", "name": "财务制度库", "document_count": 12, "chunk_count": 340, "chunk_method": "laws"},
				},
			})
		case "/api/v1/retrieval":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"chunks": []map[string]any{
						{
							"id": "rf-chk-1", "content": "差旅住宿费一线城市上限 550 元/晚。",
							"document_id": "rf-doc-1", "document_keyword": "2026差旅规范.pdf",
							"kb_id": "ds-fin-001", "similarity": 0.91,
							"vector_similarity": 0.88, "term_similarity": 0.95,
						},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cli := NewRAGFlowClient(srv.URL, "ragflow-test-key")
	ds, err := cli.ListDatasets(context.Background())
	if err != nil || len(ds) != 1 || ds[0].ID != "ds-fin-001" {
		t.Fatalf("unexpected datasets: %+v, err=%v", ds, err)
	}

	hits, err := cli.Retrieve(context.Background(), "北京出差住宿标准", []string{"ds-fin-001"}, 5, 0.2)
	if err != nil || len(hits) != 1 || hits[0].MatchType != "ragflow" || hits[0].Score != 0.91 {
		t.Fatalf("unexpected RAGFlow hits: %+v, err=%v", hits, err)
	}
}
