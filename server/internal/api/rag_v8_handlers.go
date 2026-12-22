package api

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

// ==================== 1. WEKNORA DEDICATED FAQ WORKBENCH (CRUD + DEDUP + NEGATIVES + EXPORT) ====================

func (s *Server) ensureFAQParentDoc(r *http.Request, kbID string) string {
	var docID string
	_ = s.store.Pool.QueryRow(r.Context(), `
		SELECT id FROM kb_documents WHERE kb_id=$1 AND doc_type='faq' ORDER BY created_at ASC LIMIT 1
	`, kbID).Scan(&docID)
	if docID != "" {
		return docID
	}
	docID = "doc-faq-main-" + uuid.NewString()[:6]
	_, _ = s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, chunk_count, status, doc_type, summary, headings)
		VALUES ($1,$2,'企业标准 FAQ 问答库','','faq-workbench',0,'indexed','faq','结构化 FAQ 问答库（支持相似问与反例问隔离）','[]'::jsonb)
	`, docID, kbID)
	return docID
}

func (s *Server) handleListFAQEntries(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库 FAQ"})
		return
	}
	tagFilter := strings.TrimSpace(r.URL.Query().Get("tag"))
	kw := strings.TrimSpace(r.URL.Query().Get("q"))

	q := `
		SELECT c.id, c.kb_id, c.doc_id, c.content, COALESCE(c.metadata,'{}'::jsonb),
		       COALESCE(c.tag_name,'未分类'), COALESCE(c.is_recommended,TRUE), c.enabled,
		       COALESCE(c.content_hash,''), (c.embedding IS NOT NULL), c.created_at
		FROM kb_chunks c
		JOIN kb_documents d ON d.id = c.doc_id
		WHERE c.kb_id=$1 AND (d.doc_type='faq' OR (c.metadata->>'doc_type')='faq')
	`
	args := []any{kbID}
	if tagFilter != "" {
		args = append(args, tagFilter)
		q += fmt.Sprintf(` AND COALESCE(c.tag_name,'未分类') = $%d`, len(args))
	}
	if kw != "" {
		args = append(args, escapeLikeLiteral(kw))
		q += fmt.Sprintf(` AND c.content ILIKE '%%' || $%d || '%%' ESCAPE '\'`, len(args))
	}
	q += ` ORDER BY c.created_at DESC LIMIT 500`

	rows, err := s.store.Pool.Query(r.Context(), q, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	entries := make([]drivers.FAQEntry, 0)
	tagCounts := map[string]int{}
	for rows.Next() {
		var id, kID, dID, content, tagName, hash string
		var metaRaw json.RawMessage
		var isRec, en, hasVec bool
		var ts time.Time
		if rows.Scan(&id, &kID, &dID, &content, &metaRaw, &tagName, &isRec, &en, &hash, &hasVec, &ts) != nil {
			continue
		}
		var meta map[string]any
		_ = json.Unmarshal(metaRaw, &meta)
		stdQ := strFromMap(meta, "standard_question")
		if stdQ == "" {
			stdQ = strFromMap(meta, "question")
		}
		simQs := strSliceFromMap(meta, "similar_questions")
		negQs := strSliceFromMap(meta, "negative_questions")
		answers := strSliceFromMap(meta, "answers")
		if len(answers) == 0 {
			if a := strFromMap(meta, "answer"); a != "" {
				answers = []string{a}
			}
		}
		strat := strFromMap(meta, "answer_strategy")
		if strat == "" {
			strat = "all"
		}
		if stdQ == "" {
			stdQ = strings.SplitN(content, "\n", 2)[0]
		}
		tagCounts[tagName]++
		entries = append(entries, drivers.FAQEntry{
			ID:                id,
			KBID:              kID,
			DocID:             dID,
			StandardQuestion:  stdQ,
			SimilarQuestions:  nonNilSlice(simQs),
			NegativeQuestions: nonNilSlice(negQs),
			Answers:           nonNilSlice(answers),
			AnswerStrategy:    strat,
			TagName:           tagName,
			IsRecommended:     isRec,
			Enabled:           en,
			ContentHash:       hash,
			HasVector:         hasVec,
			CreatedAt:         ts,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": entries, "tags": tagCounts, "total": len(entries)})
}

func (s *Server) handleCreateFAQEntry(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库新增 FAQ"})
		return
	}
	var body struct {
		StandardQuestion  string   `json:"standard_question"`
		SimilarQuestions  []string `json:"similar_questions"`
		NegativeQuestions []string `json:"negative_questions"`
		Answers           []string `json:"answers"`
		AnswerStrategy    string   `json:"answer_strategy"`
		TagName           string   `json:"tag_name"`
		IsRecommended     *bool    `json:"is_recommended"`
		Enabled           *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.StandardQuestion) == "" || len(body.Answers) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "标准问和至少一条标准回答不能为空"})
		return
	}
	if body.AnswerStrategy != "random" {
		body.AnswerStrategy = "all"
	}
	if strings.TrimSpace(body.TagName) == "" {
		body.TagName = "未分类"
	}
	isRec := true
	if body.IsRecommended != nil {
		isRec = *body.IsRecommended
	}
	en := true
	if body.Enabled != nil {
		en = *body.Enabled
	}

	hash := drivers.FAQContentHash(body.StandardQuestion, body.SimilarQuestions, body.Answers)
	var existsID string
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT id FROM kb_chunks WHERE kb_id=$1 AND content_hash=$2 LIMIT 1`, kbID, hash).Scan(&existsID)
	if existsID != "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "已存在完全相同的 FAQ 问答条目（内容哈希去重命中）", "existing_id": existsID})
		return
	}

	docID := s.ensureFAQParentDoc(r, kbID)
	chunkID := "faq-" + uuid.NewString()[:8]
	content := drivers.BuildFAQEmbeddingText(body.StandardQuestion, body.SimilarQuestions, body.Answers)
	metaB, _ := json.Marshal(map[string]any{
		"doc_type":           "faq",
		"standard_question":  body.StandardQuestion,
		"question":           body.StandardQuestion,
		"similar_questions":  nonNilSlice(body.SimilarQuestions),
		"negative_questions": nonNilSlice(body.NegativeQuestions),
		"answers":            nonNilSlice(body.Answers),
		"answer":             strings.Join(body.Answers, "\n"),
		"answer_strategy":    body.AnswerStrategy,
	})
	var nextIdx int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(chunk_index), -1)+1 FROM kb_chunks WHERE doc_id=$1`, docID).Scan(&nextIdx)

	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, metadata, enabled, content_hash, is_recommended, tag_name)
		VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)
	`, chunkID, kbID, docID, nextIdx, "FAQ: "+body.StandardQuestion, content, string(metaB), en, hash, isRec, body.TagName)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Compute 1024d pgvector embedding (automatically excluding negative_questions!)
	if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
		_ = pgk.UpdateChunkContent(r.Context(), chunkID, content, en)
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1) WHERE id=$1`, docID)
	s.audit(r.Context(), r, "create_faq_entry", "kb_chunk", chunkID, map[string]any{"kb_id": kbID, "tag": body.TagName})
	writeJSON(w, http.StatusCreated, map[string]any{"id": chunkID, "content_hash": hash})
}

func (s *Server) handleUpdateFAQEntry(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库 FAQ"})
		return
	}
	entryID := r.PathValue("entryId")
	var body struct {
		StandardQuestion  string   `json:"standard_question"`
		SimilarQuestions  []string `json:"similar_questions"`
		NegativeQuestions []string `json:"negative_questions"`
		Answers           []string `json:"answers"`
		AnswerStrategy    string   `json:"answer_strategy"`
		TagName           string   `json:"tag_name"`
		IsRecommended     *bool    `json:"is_recommended"`
		Enabled           *bool    `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.AnswerStrategy != "random" {
		body.AnswerStrategy = "all"
	}
	if strings.TrimSpace(body.TagName) == "" {
		body.TagName = "未分类"
	}
	isRec := true
	if body.IsRecommended != nil {
		isRec = *body.IsRecommended
	}
	en := true
	if body.Enabled != nil {
		en = *body.Enabled
	}

	content := drivers.BuildFAQEmbeddingText(body.StandardQuestion, body.SimilarQuestions, body.Answers)
	hash := drivers.FAQContentHash(body.StandardQuestion, body.SimilarQuestions, body.Answers)
	metaB, _ := json.Marshal(map[string]any{
		"doc_type":           "faq",
		"standard_question":  body.StandardQuestion,
		"question":           body.StandardQuestion,
		"similar_questions":  nonNilSlice(body.SimilarQuestions),
		"negative_questions": nonNilSlice(body.NegativeQuestions),
		"answers":            nonNilSlice(body.Answers),
		"answer":             strings.Join(body.Answers, "\n"),
		"answer_strategy":    body.AnswerStrategy,
	})
	tag, err := s.store.Pool.Exec(r.Context(), `
		UPDATE kb_chunks
		SET heading_path=$2, content=$3, metadata=$4::jsonb, enabled=$5, content_hash=$6, is_recommended=$7, tag_name=$8
		WHERE id=$1 AND kb_id=$9
	`, entryID, "FAQ: "+body.StandardQuestion, content, string(metaB), en, hash, isRec, body.TagName, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "FAQ 条目不存在或不属于当前知识库"})
		return
	}
	if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
		_ = pgk.UpdateChunkContent(r.Context(), entryID, content, en)
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": entryID, "status": "updated"})
}

func (s *Server) handleDeleteFAQEntry(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库 FAQ"})
		return
	}
	entryID := r.PathValue("entryId")
	var docID string
	_ = s.store.Pool.QueryRow(r.Context(), `DELETE FROM kb_chunks WHERE id=$1 AND kb_id=$2 RETURNING doc_id`, entryID, kbID).Scan(&docID)
	if docID != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1) WHERE id=$1`, docID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": entryID})
}

func (s *Server) handleBatchImportFAQ(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权批量导入该知识库 FAQ"})
		return
	}
	var body struct {
		Mode    string `json:"mode"` // append | replace
		DryRun  bool   `json:"dry_run"`
		Entries []struct {
			StandardQuestion  string   `json:"standard_question"`
			SimilarQuestions  []string `json:"similar_questions"`
			NegativeQuestions []string `json:"negative_questions"`
			Answers           []string `json:"answers"`
			AnswerStrategy    string   `json:"answer_strategy"`
			TagName           string   `json:"tag_name"`
			IsRecommended     bool     `json:"is_recommended"`
		} `json:"entries"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Mode == "" {
		body.Mode = "append"
	}

	existing := map[string]bool{}
	if body.Mode != "replace" {
		if rows, err := s.store.Pool.Query(r.Context(), `SELECT content_hash FROM kb_chunks WHERE kb_id=$1 AND content_hash <> ''`, kbID); err == nil {
			for rows.Next() {
				var h string
				if rows.Scan(&h) == nil {
					existing[h] = true
				}
			}
			rows.Close()
		}
	}

	toAdd := 0
	dups := 0
	seenBatch := map[string]bool{}
	for _, e := range body.Entries {
		if strings.TrimSpace(e.StandardQuestion) == "" || len(e.Answers) == 0 {
			continue
		}
		h := drivers.FAQContentHash(e.StandardQuestion, e.SimilarQuestions, e.Answers)
		if existing[h] || seenBatch[h] {
			dups++
			continue
		}
		seenBatch[h] = true
		toAdd++
	}
	if body.DryRun {
		writeJSON(w, http.StatusOK, map[string]any{
			"dry_run": true, "mode": body.Mode, "would_add": toAdd, "duplicates": dups, "total": len(body.Entries),
		})
		return
	}
	if toAdd == 0 && body.Mode != "replace" {
		writeJSON(w, http.StatusOK, map[string]any{
			"added": 0, "duplicates": dups, "mode": body.Mode,
		})
		return
	}

	if body.Mode == "replace" {
		_, _ = s.store.Pool.Exec(r.Context(), `DELETE FROM kb_chunks WHERE kb_id=$1 AND (metadata->>'doc_type')='faq'`, kbID)
	}
	docID := s.ensureFAQParentDoc(r, kbID)
	var baseIdx int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(chunk_index), -1)+1 FROM kb_chunks WHERE doc_id=$1`, docID).Scan(&baseIdx)
	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	added := 0
	seenInsert := map[string]bool{}
	for _, e := range body.Entries {
		if strings.TrimSpace(e.StandardQuestion) == "" || len(e.Answers) == 0 {
			continue
		}
		h := drivers.FAQContentHash(e.StandardQuestion, e.SimilarQuestions, e.Answers)
		if (body.Mode != "replace" && existing[h]) || seenInsert[h] {
			continue
		}
		seenInsert[h] = true
		tag := e.TagName
		if strings.TrimSpace(tag) == "" {
			tag = "未分类"
		}
		strat := e.AnswerStrategy
		if strat != "random" {
			strat = "all"
		}
		content := drivers.BuildFAQEmbeddingText(e.StandardQuestion, e.SimilarQuestions, e.Answers)
		metaB, _ := json.Marshal(map[string]any{
			"doc_type":           "faq",
			"standard_question":  e.StandardQuestion,
			"question":           e.StandardQuestion,
			"similar_questions":  nonNilSlice(e.SimilarQuestions),
			"negative_questions": nonNilSlice(e.NegativeQuestions),
			"answers":            nonNilSlice(e.Answers),
			"answer":             strings.Join(e.Answers, "\n"),
			"answer_strategy":    strat,
		})
		cid := "faq-" + uuid.NewString()[:8]
		if _, err := s.store.Pool.Exec(r.Context(), `
			INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, content, metadata, enabled, content_hash, is_recommended, tag_name)
			VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,TRUE,$8,$9,$10)
		`, cid, kbID, docID, baseIdx+added, "FAQ: "+e.StandardQuestion, content, string(metaB), h, true, tag); err == nil {
			added++
			if pgk != nil {
				_ = pgk.UpdateChunkContent(r.Context(), cid, content, true)
			}
		}
	}
	_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1) WHERE id=$1`, docID)
	writeJSON(w, http.StatusCreated, map[string]any{"added": added, "duplicates": dups, "mode": body.Mode})
}

func (s *Server) handleExportFAQ(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		s.audit(r.Context(), r, "rbac_denied", "knowledge_base", kbID, map[string]any{"action": "export_faq"})
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权导出该知识库 FAQ"})
		return
	}
	format := r.URL.Query().Get("format")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT COALESCE(c.tag_name,'未分类'), COALESCE(c.metadata,'{}'::jsonb), COALESCE(c.is_recommended,TRUE), c.enabled
		FROM kb_chunks c
		JOIN kb_documents d ON d.id = c.doc_id
		WHERE c.kb_id=$1 AND (d.doc_type='faq' OR (c.metadata->>'doc_type')='faq')
		ORDER BY c.created_at DESC
	`, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	var items []map[string]any
	for rows.Next() {
		var tag string
		var raw json.RawMessage
		var isRec, en bool
		if rows.Scan(&tag, &raw, &isRec, &en) != nil {
			continue
		}
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		stdQ := strFromMap(m, "standard_question")
		if stdQ == "" {
			stdQ = strFromMap(m, "question")
		}
		answers := strSliceFromMap(m, "answers")
		if len(answers) == 0 {
			if a := strFromMap(m, "answer"); a != "" {
				answers = []string{a}
			}
		}
		items = append(items, map[string]any{
			"tag_name":           tag,
			"standard_question":  stdQ,
			"similar_questions":  strSliceFromMap(m, "similar_questions"),
			"negative_questions": strSliceFromMap(m, "negative_questions"),
			"answers":            answers,
			"answer_strategy":    strFromMap(m, "answer_strategy"),
			"is_recommended":     isRec,
			"enabled":            en,
		})
	}

	safeKBID := sanitizeDownloadFilename(kbID)
	if format == "json" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="faq-%s.json"`, safeKBID))
		_ = json.NewEncoder(w).Encode(items)
		return
	}

	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="faq-%s.csv"`, safeKBID))
	_, _ = w.Write([]byte("\xEF\xBB\xBF"))
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"分类标签", "标准问题", "相似问法(竖线分隔)", "反例问题(竖线分隔)", "标准回答", "回答策略", "是否推荐", "状态"})
	for _, it := range items {
		sim, _ := it["similar_questions"].([]string)
		neg, _ := it["negative_questions"].([]string)
		ans, _ := it["answers"].([]string)
		_ = cw.Write(sanitizeCSVRow([]string{
			fmt.Sprint(it["tag_name"]),
			fmt.Sprint(it["standard_question"]),
			strings.Join(sim, " | "),
			strings.Join(neg, " | "),
			strings.Join(ans, "\n"),
			fmt.Sprint(it["answer_strategy"]),
			fmt.Sprint(it["is_recommended"]),
			fmt.Sprint(it["enabled"]),
		}))
	}
	cw.Flush()
}

// ==================== 2. SSRF-SAFE WEB URL IMPORT ====================

func (s *Server) handleImportKBURL(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库导入网页"})
		return
	}
	var body struct {
		URL  string   `json:"url"`
		Tags []string `json:"tags"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.URL) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "url is required"})
		return
	}
	if err := security.ValidateExternalURL(r.Context(), body.URL, false); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error(), "ssrf_blocked": "true"})
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, body.URL, nil)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	req.Header.Set("User-Agent", "CorpDock-RAG-Crawler/0.8")
	client := security.NewSafeHTTPClient(15*time.Second, false)
	resp, err := client.Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "抓取网页失败: " + err.Error()})
		return
	}
	defer resp.Body.Close()
	rawBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	title, md := drivers.CleanWebPageToMarkdown(drivers.DecodeTextBytesToUTF8(rawBytes), body.URL)
	if strings.TrimSpace(md) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "未从该网页提取到有效正文内容"})
		return
	}
	if title == "" {
		if u, err := url.Parse(body.URL); err == nil {
			title = u.Host + u.Path
		} else {
			title = "web-page"
		}
	}
	filename := title
	if len([]rune(filename)) > 60 {
		filename = string([]rune(filename)[:60])
	}
	if !strings.HasSuffix(strings.ToLower(filename), ".md") {
		filename += ".md"
	}

	docID := "doc-url-" + uuid.NewString()[:8]
	_, err = s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, status, doc_type, tags, source_url)
		VALUES ($1,$2,$3,$4,'url-crawler','indexing','document',$5,$6)
	`, docID, kbID, filename, md, nonNilSlice(body.Tags), body.URL)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if err := s.registry.Knowledge.IndexMarkdown(r.Context(), kbID, docID, md, nil); err != nil {
		s.cleanupFailedKBDoc(r.Context(), docID, "")
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "import_kb_url", "kb_document", docID, map[string]any{"kb_id": kbID, "url": body.URL})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": docID, "filename": filename, "source_url": body.URL, "chars": len([]rune(md)),
	})
}

// handleRefreshKBDocURL re-fetches a URL-imported KB document through the SSRF-safe HTTP client,
// automatically snapshots the previous version into kb_doc_revisions if changed, and re-chunks + re-embeds in place.
func (s *Server) handleRefreshKBDocURL(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权同步该知识库文档"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	var sourceURL, prevContent, prevSummary string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(source_url,''), COALESCE(raw_markdown,''), COALESCE(summary,'')
		FROM kb_documents WHERE id=$1 AND kb_id=$2
	`, docID, kbID).Scan(&sourceURL, &prevContent, &prevSummary); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标文档"})
		return
	}
	sourceURL = strings.TrimSpace(sourceURL)
	if sourceURL == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "该文档并非通过网页链接导入，无法执行网页原文同步"})
		return
	}
	if err := security.ValidateExternalURL(ctx, sourceURL, false); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error(), "ssrf_blocked": "true"})
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sourceURL, nil)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	req.Header.Set("User-Agent", "CorpDock-RAG-Crawler/0.8")
	client := security.NewSafeHTTPClient(15*time.Second, false)
	resp, err := client.Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "重新抓取网页失败：" + err.Error()})
		return
	}
	defer resp.Body.Close()
	rawBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_, md := drivers.CleanWebPageToMarkdown(drivers.DecodeTextBytesToUTF8(rawBytes), sourceURL)
	md = strings.TrimSpace(md)
	if md == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "重新抓取未提取到有效正文内容"})
		return
	}
	if md == strings.TrimSpace(prevContent) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"changed": false,
			"message": "网页原文与当前知识库版本一致，无需重新切片",
		})
		return
	}
	savedVer := s.snapshotKBDocRevision(ctx, kbID, docID, prevContent, prevSummary, "同步最新网页原文前自动留存")
	if _, err := s.store.Pool.Exec(ctx, `
		UPDATE kb_documents SET raw_markdown=$1, char_count=$2 WHERE id=$3 AND kb_id=$4
	`, md, len([]rune(md)), docID, kbID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "更新文档正文失败：" + err.Error()})
		return
	}
	chunkCnt := 0
	if s.registry != nil {
		if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
			if cnt, rErr := pgk.RechunkDocument(ctx, kbID, docID, 0, 0, ""); rErr == nil {
				chunkCnt = cnt
			}
		}
	}
	s.audit(ctx, r, "refresh_kb_doc_url", "kb_document", docID, map[string]any{
		"kb_id": kbID, "source_url": sourceURL, "snapshot_version": savedVer, "chunk_count": chunkCnt,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"changed":          true,
		"snapshot_version": savedVer,
		"char_count":       len([]rune(md)),
		"chunk_count":      chunkCnt,
		"raw_markdown":     md,
		"message":          fmt.Sprintf("已同步最新网页并重切为 %d 个切片（旧版已留存为 v%d）", chunkCnt, savedVer),
	})
}

// ==================== 3. DOCUMENT TAGS & ONE-CLICK RE-CHUNK ====================

func normalizeTags(tags []string) []string {
	seen := make(map[string]bool, len(tags))
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		t = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(t), "#"))
		if t == "" || seen[t] {
			continue
		}
		if len([]rune(t)) > 32 {
			t = string([]rune(t)[:32])
		}
		seen[t] = true
		out = append(out, t)
		if len(out) >= 20 {
			break
		}
	}
	return out
}

func mergeDocTags(existing, incoming []string, mode string) []string {
	if strings.EqualFold(strings.TrimSpace(mode), "replace") {
		return normalizeTags(incoming)
	}
	combined := make([]string, 0, len(existing)+len(incoming))
	combined = append(combined, existing...)
	combined = append(combined, incoming...)
	return normalizeTags(combined)
}

func (s *Server) handleUpdateDocTags(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库文档标签"})
		return
	}
	docID := r.PathValue("docId")
	var body struct {
		Tags []string `json:"tags"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	cleaned := normalizeTags(body.Tags)
	_, err := s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET tags=$3 WHERE id=$1 AND kb_id=$2`, docID, kbID, cleaned)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": docID, "tags": cleaned})
}

func (s *Server) handleRechunkDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权重切该知识库文档"})
		return
	}
	docID := r.PathValue("docId")
	var body struct {
		ChunkSize       int    `json:"chunk_size"`
		ChunkOverlap    int    `json:"chunk_overlap"`
		CustomSeparator string `json:"custom_separator"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	cnt, err := pgk.RechunkDocument(r.Context(), kbID, docID, body.ChunkSize, body.ChunkOverlap, body.CustomSeparator)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "rechunk_kb_doc", "kb_document", docID, map[string]any{"chunk_count": cnt, "separator": body.CustomSeparator})
	writeJSON(w, http.StatusOK, map[string]any{"id": docID, "chunk_count": cnt})
}

// handleUpdateKBDocGovernance sets a policy document's responsible owner and periodic review due date
// (or stamps "mark_reviewed" to advance review_due_at by review_cycle_days, default 180 days).
func (s *Server) handleUpdateKBDocGovernance(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该文档责任人与复核周期"})
		return
	}
	var body struct {
		OwnerName       *string `json:"owner_name"`
		ReviewCycleDays int     `json:"review_cycle_days"`
		MarkReviewed    bool    `json:"mark_reviewed"`
		ClearReviewDue  bool    `json:"clear_review_due"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的治理参数"})
		return
	}
	var exists bool
	if err := s.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM kb_documents WHERE id=$1 AND kb_id=$2)`, docID, kbID).Scan(&exists); err != nil || !exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "文档不存在"})
		return
	}

	if body.OwnerName != nil {
		owner := strings.TrimSpace(*body.OwnerName)
		if len([]rune(owner)) > 64 {
			owner = string([]rune(owner)[:64])
		}
		_, _ = s.store.Pool.Exec(ctx, `UPDATE kb_documents SET owner_name=$3 WHERE id=$1 AND kb_id=$2`, docID, kbID, owner)
	}
	if body.ClearReviewDue {
		_, _ = s.store.Pool.Exec(ctx, `UPDATE kb_documents SET review_due_at=NULL WHERE id=$1 AND kb_id=$2`, docID, kbID)
	} else if body.MarkReviewed {
		days := body.ReviewCycleDays
		if days <= 0 || days > 1095 {
			days = 180
		}
		due := time.Now().AddDate(0, 0, days)
		_, _ = s.store.Pool.Exec(ctx, `UPDATE kb_documents SET last_reviewed_at=NOW(), review_due_at=$3 WHERE id=$1 AND kb_id=$2`, docID, kbID, due)
	} else if body.ReviewCycleDays > 0 && body.ReviewCycleDays <= 1095 {
		due := time.Now().AddDate(0, 0, body.ReviewCycleDays)
		_, _ = s.store.Pool.Exec(ctx, `UPDATE kb_documents SET review_due_at=$3 WHERE id=$1 AND kb_id=$2`, docID, kbID, due)
	}

	var curOwner string
	var curDue, curLast *time.Time
	_ = s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(owner_name,''), review_due_at, last_reviewed_at
		FROM kb_documents WHERE id=$1 AND kb_id=$2
	`, docID, kbID).Scan(&curOwner, &curDue, &curLast)

	s.audit(ctx, r, "update_kb_doc_governance", "kb_document", docID, map[string]any{
		"kb_id": kbID, "owner_name": curOwner, "mark_reviewed": body.MarkReviewed, "review_cycle_days": body.ReviewCycleDays,
	})
	resp := map[string]any{"id": docID, "kb_id": kbID, "owner_name": curOwner}
	if curDue != nil {
		resp["review_due_at"] = curDue.Format(time.RFC3339)
	}
	if curLast != nil {
		resp["last_reviewed_at"] = curLast.Format(time.RFC3339)
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleAutoTagKBDoc extracts crisp Chinese enterprise domain tags and a clean 1-sentence summary
// from a KB document's filename, headings, and body (zero LLM token cost, deterministic & offline-safe).
func (s *Server) handleAutoTagKBDoc(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权为该文档智能打标"})
		return
	}
	var filename, rawMD, curSummary string
	var curTags []string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT filename, COALESCE(raw_markdown,''), COALESCE(summary,''), COALESCE(tags,'{}')
		FROM kb_documents WHERE id=$1 AND kb_id=$2
	`, docID, kbID).Scan(&filename, &rawMD, &curSummary, &curTags); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "文档不存在"})
		return
	}

	corpus := strings.ToLower(filename + "\n" + string([]rune(rawMD)[:min(len([]rune(rawMD)), 2400)]))
	domainRules := []struct {
		tag string
		kws []string
	}{
		{"差旅报销", []string{"差旅", "报销", "住宿", "餐补", "机票", "高铁"}},
		{"财务合规", []string{"财务", "发票", "税号", "对账", "付款", "预算", "账期"}},
		{"采购管理", []string{"采购", "供应商", "招标", "询价", "比价"}},
		{"人事行政", []string{"考勤", "年假", "请假", "入职", "离职", "试用期", "员工手册"}},
		{"法务合同", []string{"合同", "违约", "法务", "保密", "nda", "协议"}},
		{"审批规范", []string{"审批", "权限", "签字", "复核", "总经理"}},
		{"IT运维", []string{"wifi", "vpn", "邮箱", "账号", "服务器", "密码", "安全"}},
		{"销售与客户", []string{"销售", "客户", "报价", "商机", "回款", "crm"}},
		{"研发技术", []string{"架构", "接口", "api", "部署", "代码", "发布", "故障"}},
		{"2026新规", []string{"2026"}},
		{"2025版本", []string{"2025"}},
	}

	tagSet := make(map[string]bool)
	merged := make([]string, 0, len(curTags)+6)
	for _, t := range curTags {
		t = strings.TrimSpace(t)
		if t != "" && !tagSet[t] {
			tagSet[t] = true
			merged = append(merged, t)
		}
	}
	added := make([]string, 0, 5)
	for _, rule := range domainRules {
		if len(added) >= 5 {
			break
		}
		for _, kw := range rule.kws {
			if strings.Contains(corpus, kw) {
				if !tagSet[rule.tag] {
					tagSet[rule.tag] = true
					merged = append(merged, rule.tag)
					added = append(added, rule.tag)
				}
				break
			}
		}
	}
	if len(merged) == 0 {
		merged = []string{"企业资料"}
		added = []string{"企业资料"}
	}

	// Build concise summary if currently empty
	newSummary := strings.TrimSpace(curSummary)
	if newSummary == "" {
		headings := make([]string, 0, 4)
		for _, ln := range strings.Split(rawMD, "\n") {
			t := strings.TrimSpace(ln)
			if strings.HasPrefix(t, "#") {
				clean := strings.TrimSpace(strings.TrimLeft(t, "#"))
				if clean != "" && len(headings) < 4 {
					headings = append(headings, clean)
				}
			}
		}
		if len(headings) > 0 {
			newSummary = "核心章节涵盖：" + strings.Join(headings, " / ")
		} else {
			runes := []rune(strings.TrimSpace(strings.ReplaceAll(rawMD, "\n", " ")))
			if len(runes) > 90 {
				runes = runes[:90]
			}
			newSummary = string(runes)
		}
	}

	if _, err := s.store.Pool.Exec(ctx, `
		UPDATE kb_documents SET tags=$3, summary=$4 WHERE id=$1 AND kb_id=$2
	`, docID, kbID, merged, newSummary); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(ctx, r, "auto_tag_kb_doc", "kb_document", docID, map[string]any{
		"kb_id": kbID, "added_tags": added, "total_tags": len(merged),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"id": docID, "kb_id": kbID, "tags": merged, "added_tags": added, "summary": newSummary,
	})
}

// snapshotKBDocRevision records a historical snapshot of a KB document before an online edit or rollback.
func (s *Server) snapshotKBDocRevision(ctx context.Context, kbID, docID, content, summary, changeNote string) int {
	if s.store == nil || s.store.Pool == nil || strings.TrimSpace(content) == "" {
		return 0
	}
	p := PrincipalFromContext(ctx)
	editorName := strings.TrimSpace(p.DisplayName)
	if editorName == "" {
		editorName = p.Username
	}
	if editorName == "" {
		editorName = p.UserID
	}
	var nextVer int
	_ = s.store.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(version_num), 0) + 1 FROM kb_doc_revisions WHERE doc_id = $1`, docID).Scan(&nextVer)
	if nextVer <= 0 {
		nextVer = 1
	}
	revID := "rev-" + uuid.NewString()[:12]
	if _, err := s.store.Pool.Exec(ctx, `
		INSERT INTO kb_doc_revisions (id, kb_id, doc_id, version_num, content, summary, edited_by, edited_by_name, change_note)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, revID, kbID, docID, nextVer, content, summary, p.UserID, editorName, strings.TrimSpace(changeNote)); err != nil {
		return 0
	}
	// Keep at most 50 revisions per document to bound DB footprint
	_, _ = s.store.Pool.Exec(ctx, `
		DELETE FROM kb_doc_revisions
		WHERE doc_id = $1 AND id NOT IN (
			SELECT id FROM kb_doc_revisions WHERE doc_id = $1 ORDER BY version_num DESC LIMIT 50
		)
	`, docID)
	return nextVer
}

// handleUpdateKBDocContent allows authorized admins to quick-edit a KB document's Markdown online
// and automatically snapshot the prior version + re-chunk + re-embed in place without re-uploading.
func (s *Server) handleUpdateKBDocContent(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权编辑该知识库文档"})
		return
	}
	var body struct {
		Content    string `json:"content"`
		ChangeNote string `json:"change_note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的请求格式"})
		return
	}
	content := strings.TrimSpace(body.Content)
	if content == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "文档正文不能为空"})
		return
	}
	if len(content) > 512*1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "在线编辑正文不能超过 512 KiB"})
		return
	}

	var prevContent, prevSummary string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(raw_markdown,''), COALESCE(summary,'')
		FROM kb_documents WHERE id = $1 AND kb_id = $2
	`, docID, kbID).Scan(&prevContent, &prevSummary); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标文档"})
		return
	}

	savedRev := 0
	if strings.TrimSpace(prevContent) != "" && strings.TrimSpace(prevContent) != content {
		note := strings.TrimSpace(body.ChangeNote)
		if note == "" {
			note = "在线修订前自动快照"
		}
		savedRev = s.snapshotKBDocRevision(ctx, kbID, docID, prevContent, prevSummary, note)
	}

	tag, err := s.store.Pool.Exec(ctx, `
		UPDATE kb_documents
		SET raw_markdown = $1, char_count = $2
		WHERE id = $3 AND kb_id = $4
	`, content, len([]rune(content)), docID, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "保存文档正文失败：" + err.Error()})
		return
	}
	if tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标文档"})
		return
	}

	chunkCnt := 0
	if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
		if cnt, err := pgk.RechunkDocument(ctx, kbID, docID, 0, 0, ""); err == nil {
			chunkCnt = cnt
		}
	}
	s.audit(ctx, r, "edit_kb_doc_content", "kb_document", docID, map[string]any{
		"kb_id": kbID, "char_count": len([]rune(content)), "chunk_count": chunkCnt,
		"snapshot_version": savedRev, "change_note": strings.TrimSpace(body.ChangeNote),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"id":               docID,
		"char_count":       len([]rune(content)),
		"chunk_count":      chunkCnt,
		"snapshot_version": savedRev,
	})
}

// handleListKBDocRevisions lists historical policy snapshots for a KB document (department ACL enforced).
func (s *Server) handleListKBDocRevisions(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库文档的历史版本"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{"items": []any{}})
		return
	}
	rows, err := s.store.Pool.Query(ctx, `
		SELECT id, kb_id, doc_id, version_num, content, COALESCE(summary,''),
		       COALESCE(edited_by,''), COALESCE(edited_by_name,''), COALESCE(change_note,''), created_at
		FROM kb_doc_revisions
		WHERE kb_id = $1 AND doc_id = $2
		ORDER BY version_num DESC
		LIMIT 50
	`, kbID, docID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "查询文档历史版本失败：" + err.Error()})
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, kID, dID, content, summary, editedBy, editedByName, note string
		var ver int
		var ts time.Time
		if rows.Scan(&id, &kID, &dID, &ver, &content, &summary, &editedBy, &editedByName, &note, &ts) == nil {
			items = append(items, map[string]any{
				"id":             id,
				"kb_id":          kID,
				"doc_id":         dID,
				"version_num":    ver,
				"content":        content,
				"summary":        summary,
				"char_count":     len([]rune(content)),
				"edited_by":      editedBy,
				"edited_by_name": editedByName,
				"change_note":    note,
				"created_at":     ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

// handleRollbackKBDocRevision restores a prior KB document snapshot, saves a safety backup of the current
// content first, and re-chunks + re-indexes vectors in place.
func (s *Server) handleRollbackKBDocRevision(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	docID := strings.TrimSpace(r.PathValue("docId"))
	revID := strings.TrimSpace(r.PathValue("revId"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权回滚该知识库文档"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	var targetVer int
	var targetContent, targetSummary string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT version_num, content, COALESCE(summary,'')
		FROM kb_doc_revisions
		WHERE id = $1 AND kb_id = $2 AND doc_id = $3
	`, revID, kbID, docID).Scan(&targetVer, &targetContent, &targetSummary); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到指定的历史版本快照"})
		return
	}
	var curContent, curSummary string
	if err := s.store.Pool.QueryRow(ctx, `
		SELECT COALESCE(raw_markdown,''), COALESCE(summary,'')
		FROM kb_documents WHERE id = $1 AND kb_id = $2
	`, docID, kbID).Scan(&curContent, &curSummary); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "未找到目标文档"})
		return
	}

	backupVer := 0
	if strings.TrimSpace(curContent) != "" && strings.TrimSpace(curContent) != strings.TrimSpace(targetContent) {
		backupVer = s.snapshotKBDocRevision(ctx, kbID, docID, curContent, curSummary, fmt.Sprintf("回滚至 v%d 前自动留存", targetVer))
	}

	if _, err := s.store.Pool.Exec(ctx, `
		UPDATE kb_documents SET raw_markdown = $1, char_count = $2 WHERE id = $3 AND kb_id = $4
	`, targetContent, len([]rune(targetContent)), docID, kbID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "回滚文档正文失败：" + err.Error()})
		return
	}

	chunkCnt := 0
	if s.registry != nil {
		if pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine); ok {
			if cnt, err := pgk.RechunkDocument(ctx, kbID, docID, 0, 0, ""); err == nil {
				chunkCnt = cnt
			}
		}
	}
	s.audit(ctx, r, "rollback_kb_doc_revision", "kb_document", docID, map[string]any{
		"kb_id": kbID, "restored_version": targetVer, "backup_version": backupVer, "chunk_count": chunkCnt,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"id":               docID,
		"restored_version": targetVer,
		"backup_version":   backupVer,
		"char_count":       len([]rune(targetContent)),
		"chunk_count":      chunkCnt,
		"raw_markdown":     targetContent,
	})
}

// handleReparseKBDoc fetches the original uploaded binary from ObjectStore (RustFS/S3/OSS)
// and re-runs the KB's latest DocParser + VLM/ASR + Chunking + Embedding pipeline in place.
func (s *Server) handleReparseKBDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权重解析该知识库文档"})
		return
	}
	docID := r.PathValue("docId")
	if r.URL.Query().Get("retry") == "1" {
		s.retryUpload(w, r, kbID, docID)
		return
	}

	var reparseBody struct {
		ParserEngine string `json:"parser_engine"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&reparseBody)
	}
	overrideEngine := strings.TrimSpace(reparseBody.ParserEngine)

	var filename, objKey string
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT filename, COALESCE(object_key,'') FROM kb_documents WHERE id=$1 AND kb_id=$2
	`, docID, kbID).Scan(&filename, &objKey)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "文档不存在"})
		return
	}
	if objKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "该文档为粘贴文本或网页导入，未归档原始二进制文件，请使用「重切」调整分块策略"})
		return
	}
	if s.registry.Storage == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "对象存储引擎未就绪，无法读取原始文件"})
		return
	}
	rc, _, err := s.registry.Storage.Get(r.Context(), objKey)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "从对象存储读取原始文件失败: " + err.Error()})
		return
	}
	defer rc.Close()
	rawBytes, err := io.ReadAll(io.LimitReader(rc, 32<<20))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "读取对象存储数据流失败: " + err.Error()})
		return
	}

	pgk, isPG := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	var md string
	parserUsed := s.registry.Parser.Name()
	var parseTrace drivers.ParseTrace
	var parsedImages []core.ParsedImageAsset
	if dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser); ok {
		kbCfg := drivers.DefaultKBFullConfig()
		if isPG {
			kbCfg = pgk.LoadKBConfig(r.Context(), kbID)
		}
		rules := kbCfg.ParserEngineRules
		if overrideEngine != "" {
			ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(filename)), ".")
			if ext != "" {
				rules = append([]drivers.ParserEngineRule{{
					Group:      "override",
					Extensions: []string{ext},
					Engine:     overrideEngine,
				}}, rules...)
			}
		}
		rich, pErr := dr.ParseRich(r.Context(), filename, bytes.NewReader(rawBytes), drivers.DocParseOptions{
			Rules:       rules,
			EnableVLM:   kbCfg.ImageProcessing.Enabled,
			VLMPipeline: kbCfg.ImageProcessing.Pipeline,
			VLMModelID:  kbCfg.ImageProcessing.VLMModelID,
			VLMPrompt:   kbCfg.ImageProcessing.CustomPrompt,
			MaxImages:   kbCfg.ImageProcessing.MaxImagesPerDoc,
			EnableASR:   kbCfg.AudioProcessing.Enabled,
			ASRModelID:  kbCfg.AudioProcessing.ASRModelID,
			ASRLanguage: kbCfg.AudioProcessing.Language,
			ASRPrompt:   kbCfg.AudioProcessing.Prompt,
		})
		if pErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "重新解析失败: " + pErr.Error()})
			return
		}
		md = rich.Markdown
		parserUsed = rich.EngineUsed
		parseTrace = rich.Trace
		parsedImages = rich.Images
	} else {
		md, err = s.registry.Parser.ParseToMarkdown(r.Context(), filename, bytes.NewReader(rawBytes))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "重新解析失败: " + err.Error()})
			return
		}
		parseTrace = drivers.ParseTrace{RequestedEngine: parserUsed, ActualEngine: parserUsed}
	}

	traceBytes, _ := json.Marshal(parseTrace)
	if len(traceBytes) == 0 {
		traceBytes = []byte("{}")
	}

	// Zero-Downtime Reparse (WeKnora v0.9.1 #5024): keep existing chunks 100% live & searchable
	// until IndexDocumentV2 finishes embedding and atomically swaps chunks inside a PG transaction.
	chunkCount := 0
	if isPG {
		cnt, iErr := pgk.IndexDocumentV2(r.Context(), kbID, docID, filename, md, parsedImages)
		if iErr != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "重新索引失败（已自动保留原有切片，不影响检索）: " + iErr.Error()})
			return
		}
		chunkCount = cnt
	}
	_, err = s.store.Pool.Exec(r.Context(), `
		UPDATE kb_documents SET raw_markdown=$3, parser_used=$4, parser_trace=$5::jsonb, status='indexed' WHERE id=$1 AND kb_id=$2
	`, docID, kbID, md, parserUsed, string(traceBytes))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "reparse_kb_doc", "kb_document", docID, map[string]any{
		"kb_id": kbID, "filename": filename, "parser": parserUsed, "parser_trace": parseTrace, "chunks": chunkCount, "images": len(parsedImages),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"id": docID, "kb_id": kbID, "filename": filename, "parser": parserUsed, "parser_used": parserUsed,
		"parser_trace": parseTrace,
		"chars":        len([]rune(md)), "chunks": chunkCount, "chunk_count": chunkCount,
		"images": len(parsedImages), "images_count": len(parsedImages), "status": "indexed",
	})
}

func (s *Server) handleBatchDeleteKBDocs(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权批量删除该知识库文档"})
		return
	}
	var body struct {
		DocIDs []string `json:"doc_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.DocIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "doc_ids 不能为空"})
		return
	}
	if len(body.DocIDs) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次最多批量删除 200 篇文档"})
		return
	}
	deletedIDs := make([]string, 0, len(body.DocIDs))
	gcCount := 0
	for _, docID := range body.DocIDs {
		docID = strings.TrimSpace(docID)
		if docID == "" {
			continue
		}
		var objKey, rawMD string
		_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(object_key,''), COALESCE(raw_markdown,'') FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID).Scan(&objKey, &rawMD)
		extraKeys := extractKBImageStorageKeys(rawMD)
		if rows, qErr := s.store.Pool.Query(r.Context(), `SELECT DISTINCT COALESCE(image_object_key,'') FROM kb_chunks WHERE doc_id=$1 AND kb_id=$2 AND COALESCE(image_object_key,'') <> ''`, docID, kbID); qErr == nil {
			for rows.Next() {
				var imgKey string
				if rows.Scan(&imgKey) == nil && imgKey != "" {
					extraKeys = append(extraKeys, imgKey)
				}
			}
			rows.Close()
		}
		tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID)
		if err == nil && tag.RowsAffected() > 0 {
			deletedIDs = append(deletedIDs, docID)
			gcCount += s.gcKBDocumentObjects(r.Context(), kbID, docID, objKey, extraKeys...)
		}
	}
	s.audit(r.Context(), r, "batch_delete_kb_docs", "knowledge_base", kbID, map[string]any{
		"deleted_count": len(deletedIDs), "object_gc_count": gcCount,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"deleted_count": len(deletedIDs), "deleted_ids": deletedIDs, "object_gc_count": gcCount,
	})
}

// handleMoveKBDocs atomically moves or copies documents between two Knowledge Bases while preserving
// existing pgvector embeddings, multimodal image refs, and parent/child chunk pointers (zero re-embedding cost).
func (s *Server) handleMoveKBDocs(w http.ResponseWriter, r *http.Request) {
	srcKBID := strings.TrimSpace(r.PathValue("id"))
	if !s.canAccessKB(r.Context(), srcKBID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权操作来源知识库文档"})
		return
	}
	var body struct {
		DocIDs     []string `json:"doc_ids"`
		TargetKBID string   `json:"target_kb_id"`
		Mode       string   `json:"mode"` // move (default) | copy
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.DocIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "doc_ids 不能为空"})
		return
	}
	if len(body.DocIDs) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次最多操作 200 篇文档"})
		return
	}
	targetKBID := strings.TrimSpace(body.TargetKBID)
	if targetKBID == "" || targetKBID == srcKBID {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请选择与当前库不同的目标知识库"})
		return
	}
	if !s.canAccessKB(r.Context(), targetKBID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向目标知识库写入或移动文档"})
		return
	}
	var targetName string
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT name FROM knowledge_bases WHERE id=$1`, targetKBID).Scan(&targetName); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "目标知识库不存在"})
		return
	}
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode != "copy" {
		mode = "move"
	}

	tx, err := s.store.Pool.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(r.Context())

	processedIDs := make([]string, 0, len(body.DocIDs))
	chunksTransferred := int64(0)

	for _, rawID := range body.DocIDs {
		docID := strings.TrimSpace(rawID)
		if docID == "" {
			continue
		}
		if mode == "move" {
			tag, err := tx.Exec(r.Context(), `UPDATE kb_documents SET kb_id=$1 WHERE id=$2 AND kb_id=$3`, targetKBID, docID, srcKBID)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "移动文档失败: " + err.Error()})
				return
			}
			if tag.RowsAffected() == 0 {
				continue
			}
			cTag, err := tx.Exec(r.Context(), `UPDATE kb_chunks SET kb_id=$1 WHERE doc_id=$2 AND kb_id=$3`, targetKBID, docID, srcKBID)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "同步切片归属失败: " + err.Error()})
				return
			}
			chunksTransferred += cTag.RowsAffected()
			if _, err := tx.Exec(r.Context(), `UPDATE kb_entities SET kb_id=$1 WHERE doc_id=$2 AND kb_id=$3`, targetKBID, docID, srcKBID); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "同步图谱实体归属失败: " + err.Error()})
				return
			}
			if _, err := tx.Exec(r.Context(), `UPDATE kb_relations SET kb_id=$1 WHERE doc_id=$2 AND kb_id=$3`, targetKBID, docID, srcKBID); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "同步图谱关系归属失败: " + err.Error()})
				return
			}
			processedIDs = append(processedIDs, docID)
		} else {
			// Copy mode: clone document & chunks with intact pgvector embeddings and remapped parent_chunk_id
			newDocID := "doc-" + uuid.NewString()[:8]
			tag, err := tx.Exec(r.Context(), `
				INSERT INTO kb_documents (
					id, kb_id, filename, raw_markdown, parser_used, chunk_count, status,
					summary, headings, doc_type, char_count, tags, source_url, source_path, custom_separator,
					object_key, object_size, storage_provider
				)
				SELECT
					$1, $2, filename, raw_markdown, parser_used, chunk_count, status,
					summary, headings, doc_type, char_count, tags, source_url, source_path, custom_separator,
					object_key, object_size, storage_provider
				FROM kb_documents
				WHERE id=$3 AND kb_id=$4
			`, newDocID, targetKBID, docID, srcKBID)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "复制文档失败: " + err.Error()})
				return
			}
			if tag.RowsAffected() == 0 {
				continue
			}
			// Read old chunk IDs to build deterministic old->new parent mapping
			rows, err := tx.Query(r.Context(), `SELECT id FROM kb_chunks WHERE doc_id=$1 AND kb_id=$2 ORDER BY chunk_index ASC`, docID, srcKBID)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "读取文档切片失败: " + err.Error()})
				return
			}
			idMap := make(map[string]string)
			oldOrder := make([]string, 0)
			for rows.Next() {
				var oldCID string
				if rows.Scan(&oldCID) == nil {
					oldOrder = append(oldOrder, oldCID)
					idMap[oldCID] = "chk-" + uuid.NewString()[:8]
				}
			}
			rows.Close()

			for _, oldCID := range oldOrder {
				newCID := idMap[oldCID]
				var oldParent string
				_ = tx.QueryRow(r.Context(), `SELECT COALESCE(parent_chunk_id,'') FROM kb_chunks WHERE id=$1`, oldCID).Scan(&oldParent)
				newParent := ""
				if oldParent != "" {
					if mapped, ok := idMap[oldParent]; ok {
						newParent = mapped
					}
				}
				cTag, err := tx.Exec(r.Context(), `
					INSERT INTO kb_chunks (
						id, kb_id, doc_id, chunk_index, content, embedding, heading_path, metadata,
						enabled, content_hash, is_recommended, tag_name, chunk_type, parent_chunk_id,
						image_object_key, image_url, context_header
					)
					SELECT
						$1, $2, $3, chunk_index, content, embedding, heading_path, metadata,
						enabled, content_hash, is_recommended, tag_name, chunk_type, $4,
						image_object_key, image_url, context_header
					FROM kb_chunks
					WHERE id=$5
				`, newCID, targetKBID, newDocID, newParent, oldCID)
				if err != nil {
					writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "复制切片失败: " + err.Error()})
					return
				}
				chunksTransferred += cTag.RowsAffected()
			}
			processedIDs = append(processedIDs, newDocID)
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "提交事务失败: " + err.Error()})
		return
	}

	actionName := "move_kb_documents"
	if mode == "copy" {
		actionName = "copy_kb_documents"
	}
	s.audit(r.Context(), r, actionName, "knowledge_base", srcKBID, map[string]any{
		"target_kb_id": targetKBID, "target_kb_name": targetName,
		"mode": mode, "processed_count": len(processedIDs), "chunks_transferred": chunksTransferred,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"mode":               mode,
		"source_kb_id":       srcKBID,
		"target_kb_id":       targetKBID,
		"target_kb_name":     targetName,
		"processed_count":    len(processedIDs),
		"processed_ids":      processedIDs,
		"chunks_transferred": chunksTransferred,
	})
}

func (s *Server) handleBatchTagKBDocs(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权批量打标该知识库文档"})
		return
	}
	var body struct {
		DocIDs []string `json:"doc_ids"`
		Tags   []string `json:"tags"`
		Mode   string   `json:"mode"` // append (default) | replace
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.DocIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "doc_ids 不能为空"})
		return
	}
	if len(body.DocIDs) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次最多批量打标 200 篇文档"})
		return
	}
	mode := strings.TrimSpace(body.Mode)
	if mode == "" {
		mode = "append"
	}
	updated := 0
	for _, docID := range body.DocIDs {
		docID = strings.TrimSpace(docID)
		if docID == "" {
			continue
		}
		var existing []string
		err := s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(tags,'{}') FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID).Scan(&existing)
		if err != nil {
			continue
		}
		merged := mergeDocTags(existing, body.Tags, mode)
		if tag, uErr := s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET tags=$3 WHERE id=$1 AND kb_id=$2`, docID, kbID, merged); uErr == nil && tag.RowsAffected() > 0 {
			updated++
		}
	}
	s.audit(r.Context(), r, "batch_tag_kb_docs", "knowledge_base", kbID, map[string]any{
		"updated_count": updated, "mode": mode, "tags": normalizeTags(body.Tags),
	})
	writeJSON(w, http.StatusOK, map[string]any{"updated_count": updated, "mode": mode})
}

// ==================== 4. LIGHTWEIGHT PG17 KNOWLEDGE GRAPH ====================

func (s *Server) handleExtractKBGraph(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权对该知识库抽取图谱"})
		return
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	ents, rels, err := pgk.ExtractKBGraph(r.Context(), kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "extract_kb_graph", "knowledge_base", kbID, map[string]any{"entities": ents, "relations": rels})
	writeJSON(w, http.StatusOK, map[string]any{"kb_id": kbID, "entities_count": ents, "relations_count": rels})
}

func (s *Server) handleGetKBGraph(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库图谱"})
		return
	}
	entities := make([]drivers.KGEntity, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, doc_id, name, entity_type, description
		FROM kb_entities WHERE kb_id=$1 ORDER BY entity_type ASC, name ASC LIMIT 300
	`, kbID); err == nil {
		for rows.Next() {
			var e drivers.KGEntity
			if rows.Scan(&e.ID, &e.KBID, &e.DocID, &e.Name, &e.EntityType, &e.Description) == nil {
				entities = append(entities, e)
			}
		}
		rows.Close()
	}

	relations := make([]drivers.KGRelation, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, doc_id, source_entity, relation, target_entity, evidence
		FROM kb_relations WHERE kb_id=$1 ORDER BY created_at DESC LIMIT 400
	`, kbID); err == nil {
		for rows.Next() {
			var rel drivers.KGRelation
			if rows.Scan(&rel.ID, &rel.KBID, &rel.DocID, &rel.SourceEntity, &rel.Relation, &rel.TargetEntity, &rel.Evidence) == nil {
				relations = append(relations, rel)
			}
		}
		rows.Close()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"kb_id":           kbID,
		"entities":        entities,
		"relations":       relations,
		"entities_count":  len(entities),
		"relations_count": len(relations),
	})
}

func strFromMap(m map[string]any, key string) string {
	if v, ok := m[key].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func strSliceFromMap(m map[string]any, key string) []string {
	raw, ok := m[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, x := range raw {
		if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

// handleKBReviewRadar aggregates overdue and upcoming-expiry (<=30d) enterprise policy documents
// across all knowledge bases visible to the current principal (strict department RBAC).
func (s *Server) handleKBReviewRadar(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"overdue_count":    0,
			"due_soon_count":   0,
			"unassigned_count": 0,
			"items":            []any{},
		})
		return
	}
	baseWhere := `1=1`
	var args []any
	if !p.IsSuperAdmin() {
		baseWhere = `kb.allowed_dept_ids && $1::text[]`
		args = append(args, p.DeptChain)
	}

	var overdueCnt, dueSoonCnt, unassignedCnt int
	_ = s.store.Pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE d.review_due_at IS NOT NULL AND d.review_due_at < NOW()),
			COUNT(*) FILTER (WHERE d.review_due_at IS NOT NULL AND d.review_due_at >= NOW() AND d.review_due_at <= NOW() + INTERVAL '30 days'),
			COUNT(*) FILTER (WHERE COALESCE(d.owner_name, '') = '')
		FROM kb_documents d
		JOIN knowledge_bases kb ON kb.id = d.kb_id
		WHERE `+baseWhere, args...).Scan(&overdueCnt, &dueSoonCnt, &unassignedCnt)

	rows, err := s.store.Pool.Query(ctx, `
		SELECT d.id, d.kb_id, kb.name, d.filename, COALESCE(d.owner_name,''), d.review_due_at, d.last_reviewed_at
		FROM kb_documents d
		JOIN knowledge_bases kb ON kb.id = d.kb_id
		WHERE `+baseWhere+`
		  AND d.review_due_at IS NOT NULL
		  AND d.review_due_at <= NOW() + INTERVAL '30 days'
		ORDER BY d.review_due_at ASC
		LIMIT 50
	`, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	now := time.Now()
	items := make([]map[string]any, 0, 16)
	for rows.Next() {
		var did, kbid, kbname, fn, owner string
		var dueAt, lastRev *time.Time
		if rows.Scan(&did, &kbid, &kbname, &fn, &owner, &dueAt, &lastRev) == nil && dueAt != nil {
			daysLeft := int(dueAt.Sub(now).Hours() / 24)
			status := "due_soon"
			if dueAt.Before(now) {
				status = "overdue"
			}
			item := map[string]any{
				"doc_id":        did,
				"kb_id":         kbid,
				"kb_name":       kbname,
				"filename":      fn,
				"owner_name":    owner,
				"review_due_at": dueAt.UTC(),
				"days_left":     daysLeft,
				"status":        status,
			}
			if lastRev != nil {
				item["last_reviewed_at"] = lastRev.UTC()
			}
			items = append(items, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"overdue_count":    overdueCnt,
		"due_soon_count":   dueSoonCnt,
		"unassigned_count": unassignedCnt,
		"items":            items,
	})
}

// handleBatchReviewKBDocs marks 1..100 documents inside a single KB as reviewed and extends review_due_at.
func (s *Server) handleBatchReviewKBDocs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	kbID := strings.TrimSpace(r.PathValue("id"))
	if !s.canAccessKB(ctx, kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权批量复核该知识库文档"})
		return
	}
	var body struct {
		DocIDs          []string `json:"doc_ids"`
		ReviewCycleDays int      `json:"review_cycle_days"`
		OwnerName       string   `json:"owner_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的批量复核参数"})
		return
	}
	if len(body.DocIDs) == 0 || len(body.DocIDs) > 100 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "每次批量复核需选择 1～100 篇文档"})
		return
	}
	days := body.ReviewCycleDays
	if days <= 0 {
		days = 180
	}
	if days > 1095 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "复核周期不能超过 1095 天（3 年）"})
		return
	}
	due := time.Now().AddDate(0, 0, days)
	owner := strings.TrimSpace(body.OwnerName)
	if len([]rune(owner)) > 64 {
		owner = string([]rune(owner)[:64])
	}

	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "database unavailable"})
		return
	}
	var updated int64
	if owner != "" {
		tag, err := s.store.Pool.Exec(ctx, `
			UPDATE kb_documents
			SET last_reviewed_at = NOW(), review_due_at = $3, owner_name = $4
			WHERE kb_id = $1 AND id = ANY($2::text[])
		`, kbID, body.DocIDs, due, owner)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		updated = tag.RowsAffected()
	} else {
		tag, err := s.store.Pool.Exec(ctx, `
			UPDATE kb_documents
			SET last_reviewed_at = NOW(), review_due_at = $3
			WHERE kb_id = $1 AND id = ANY($2::text[])
		`, kbID, body.DocIDs, due)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		updated = tag.RowsAffected()
	}

	s.audit(ctx, r, "batch_review_kb_docs", "knowledge_base", kbID, map[string]any{
		"doc_count":         updated,
		"review_cycle_days": days,
		"owner_name":        owner,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                true,
		"updated_count":     updated,
		"review_cycle_days": days,
		"review_due_at":     due.UTC(),
	})
}
