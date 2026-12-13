package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// RAGFlowClient implements a real REST adapter for external RAGFlow servers (v0.15+ / 2026 API).
// Allows large enterprises with 16GB+ RAM / GPUs to hot-plug RAGFlow DeepDoc + Infinity/ES via CorpDock Module Space.
type RAGFlowClient struct {
	BaseURL string
	APIKey  string
	HTTP    *http.Client
}

type RAGFlowDataset struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	DocumentCount int    `json:"document_count"`
	ChunkCount    int    `json:"chunk_count"`
	ChunkMethod   string `json:"chunk_method"`
}

func NewRAGFlowClient(baseURL, apiKey string) *RAGFlowClient {
	return &RAGFlowClient{
		BaseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		APIKey:  strings.TrimSpace(apiKey),
		HTTP:    &http.Client{Timeout: 20 * time.Second},
	}
}

func (c *RAGFlowClient) ListDatasets(ctx context.Context) ([]RAGFlowDataset, error) {
	if c.BaseURL == "" || c.APIKey == "" {
		return nil, fmt.Errorf("RAGFlow BaseURL 或 APIKey 未配置")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.BaseURL+"/api/v1/datasets?page=1&page_size=50", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.APIKey)

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("RAGFlow HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	var parsed struct {
		Code    int              `json:"code"`
		Message string           `json:"message"`
		Data    []RAGFlowDataset `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	if parsed.Code != 0 {
		return nil, fmt.Errorf("RAGFlow error %d: %s", parsed.Code, parsed.Message)
	}
	return parsed.Data, nil
}

// Retrieve queries RAGFlow's /api/v1/retrieval endpoint scoped strictly to the caller's authorized dataset IDs.
func (c *RAGFlowClient) Retrieve(ctx context.Context, query string, datasetIDs []string, topK int, threshold float64) ([]RankedHit, error) {
	if c.BaseURL == "" || c.APIKey == "" {
		return nil, fmt.Errorf("RAGFlow 未配置")
	}
	if len(datasetIDs) == 0 {
		return nil, fmt.Errorf("未指定授权的 RAGFlow dataset_ids")
	}
	if topK <= 0 {
		topK = 5
	}
	if threshold <= 0 {
		threshold = 0.2
	}
	payload, _ := json.Marshal(map[string]any{
		"question":                 query,
		"dataset_ids":              datasetIDs,
		"top_k":                    topK * 3,
		"page_size":                topK,
		"similarity_threshold":     threshold,
		"vector_similarity_weight": 0.65,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/api/v1/retrieval", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.APIKey)

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("RAGFlow retrieval HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}

	var parsed struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    struct {
			Chunks []struct {
				ID               string  `json:"id"`
				Content          string  `json:"content"`
				DocumentID       string  `json:"document_id"`
				DocumentKeyword  string  `json:"document_keyword"`
				KBID             string  `json:"kb_id"`
				Similarity       float64 `json:"similarity"`
				VectorSimilarity float64 `json:"vector_similarity"`
				TermSimilarity   float64 `json:"term_similarity"`
			} `json:"chunks"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	if parsed.Code != 0 {
		return nil, fmt.Errorf("RAGFlow retrieval error %d: %s", parsed.Code, parsed.Message)
	}

	hits := make([]RankedHit, 0, len(parsed.Data.Chunks))
	for _, ch := range parsed.Data.Chunks {
		title := ch.DocumentKeyword
		if title == "" {
			title = ch.DocumentID
		}
		hits = append(hits, RankedHit{
			ChunkID:      ch.ID,
			DocumentID:   ch.DocumentID,
			KBID:         ch.KBID,
			KBName:       "RAGFlow External",
			Title:        title,
			Content:      ch.Content,
			DocType:      "document",
			VectorScore:  round4(ch.VectorSimilarity),
			KeywordScore: round4(ch.TermSimilarity),
			Score:        round4(ch.Similarity),
			MatchType:    "ragflow",
		})
	}
	return hits, nil
}
