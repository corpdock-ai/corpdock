package api

import (
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type kbAnalyticsDoc struct {
	ID           string `json:"id"`
	Filename     string `json:"filename"`
	OwnerName    string `json:"owner_name"`
	ChunkCount   int    `json:"chunk_count"`
	CharCount    int    `json:"char_count"`
	Citations30d int    `json:"citations_30d"`
	AgeDays      int    `json:"age_days"`
}

type kbAnalyticsResult struct {
	KBID              string           `json:"kb_id"`
	TotalDocs         int              `json:"total_docs"`
	CitedDocsCount    int              `json:"cited_docs_count"`
	ZeroHitDocsCount  int              `json:"zero_hit_docs_count"`
	UtilizationPct    int              `json:"utilization_pct"`
	TotalCitations30d int              `json:"total_citations_30d"`
	TopCitedDocs      []kbAnalyticsDoc `json:"top_cited_docs"`
	ZeroHitDocs       []kbAnalyticsDoc `json:"zero_hit_docs"`
}

// computeKBCitationStats matches KB documents against recent 30-day event texts/metadata to rank
// the most cited policies and identify zero-hit documents cleanly.
func computeKBCitationStats(kbID string, docs []kbAnalyticsDoc, evidenceTexts []string) kbAnalyticsResult {
	res := kbAnalyticsResult{
		KBID:         kbID,
		TotalDocs:    len(docs),
		TopCitedDocs: make([]kbAnalyticsDoc, 0),
		ZeroHitDocs:  make([]kbAnalyticsDoc, 0),
	}
	if len(docs) == 0 {
		return res
	}

	lowerEvidence := make([]string, 0, len(evidenceTexts))
	for _, ev := range evidenceTexts {
		if t := strings.TrimSpace(ev); t != "" {
			lowerEvidence = append(lowerEvidence, strings.ToLower(t))
		}
	}

	scored := make([]kbAnalyticsDoc, len(docs))
	copy(scored, docs)

	for i := range scored {
		d := &scored[i]
		idNeedle := strings.ToLower(strings.TrimSpace(d.ID))
		fnNeedle := strings.ToLower(strings.TrimSpace(d.Filename))
		stem := strings.TrimSuffix(fnNeedle, strings.ToLower(filepath.Ext(fnNeedle)))
		hits := 0
		for _, ev := range lowerEvidence {
			if (idNeedle != "" && strings.Contains(ev, idNeedle)) ||
				(fnNeedle != "" && strings.Contains(ev, fnNeedle)) ||
				(len([]rune(stem)) >= 4 && strings.Contains(ev, stem)) {
				hits++
			}
		}
		d.Citations30d = hits
		res.TotalCitations30d += hits
		if hits > 0 {
			res.CitedDocsCount++
			res.TopCitedDocs = append(res.TopCitedDocs, *d)
		} else {
			res.ZeroHitDocsCount++
			res.ZeroHitDocs = append(res.ZeroHitDocs, *d)
		}
	}

	if res.TotalDocs > 0 {
		res.UtilizationPct = (res.CitedDocsCount * 100) / res.TotalDocs
	}
	sort.Slice(res.TopCitedDocs, func(i, j int) bool {
		if res.TopCitedDocs[i].Citations30d != res.TopCitedDocs[j].Citations30d {
			return res.TopCitedDocs[i].Citations30d > res.TopCitedDocs[j].Citations30d
		}
		return res.TopCitedDocs[i].Filename < res.TopCitedDocs[j].Filename
	})
	if len(res.TopCitedDocs) > 10 {
		res.TopCitedDocs = res.TopCitedDocs[:10]
	}
	sort.Slice(res.ZeroHitDocs, func(i, j int) bool {
		if res.ZeroHitDocs[i].AgeDays != res.ZeroHitDocs[j].AgeDays {
			return res.ZeroHitDocs[i].AgeDays > res.ZeroHitDocs[j].AgeDays
		}
		return res.ZeroHitDocs[i].Filename < res.ZeroHitDocs[j].Filename
	})
	if len(res.ZeroHitDocs) > 15 {
		res.ZeroHitDocs = res.ZeroHitDocs[:15]
	}
	return res
}

func (s *Server) handleKBAnalytics(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	if kbID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing kb id"})
		return
	}
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库引用热度分析"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, computeKBCitationStats(kbID, nil, nil))
		return
	}

	docs := make([]kbAnalyticsDoc, 0, 32)
	now := time.Now()
	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, filename, COALESCE(owner_name,''), COALESCE(chunk_count,0), COALESCE(char_count,0), created_at
		FROM kb_documents
		WHERE kb_id = $1
		ORDER BY created_at DESC LIMIT 300
	`, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	for rows.Next() {
		var d kbAnalyticsDoc
		var createdAt time.Time
		if rows.Scan(&d.ID, &d.Filename, &d.OwnerName, &d.ChunkCount, &d.CharCount, &createdAt) == nil {
			d.AgeDays = int(now.Sub(createdAt).Hours() / 24)
			if d.AgeDays < 0 {
				d.AgeDays = 0
			}
			docs = append(docs, d)
		}
	}
	rows.Close()

	evidence := make([]string, 0, 128)
	if evRows, evErr := s.store.Pool.Query(ctx, `
		SELECT LEFT(content, 4000) || ' ' || LEFT(metadata::text, 2000)
		FROM session_events
		WHERE created_at >= NOW() - INTERVAL '30 days'
		  AND event_type IN ('tool_result', 'message')
		ORDER BY created_at DESC LIMIT 400
	`); evErr == nil {
		for evRows.Next() {
			var txt string
			if evRows.Scan(&txt) == nil && txt != "" {
				evidence = append(evidence, txt)
			}
		}
		evRows.Close()
	}

	writeJSON(w, http.StatusOK, computeKBCitationStats(kbID, docs, evidence))
}
