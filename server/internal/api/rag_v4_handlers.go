package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

var kbImageKeyPattern = regexp.MustCompile(`kb-images(?:/|%2[fF])[a-zA-Z0-9._%\-/]+`)

// extractKBImageStorageKeys parses all unique, traversal-free kb-images/... object keys referenced
// in document markdown or chunk text (both raw and URL-encoded query links) so RustFS GC cleans
// up extracted multimodal images written under kb-images/{batchID}/{file}.
func extractKBImageStorageKeys(texts ...string) []string {
	seen := make(map[string]struct{})
	var out []string
	for _, txt := range texts {
		if !strings.Contains(txt, "kb-images") {
			continue
		}
		for _, raw := range kbImageKeyPattern.FindAllString(txt, -1) {
			decoded := raw
			if u, err := url.QueryUnescape(raw); err == nil {
				decoded = u
			}
			decoded = strings.TrimRight(decoded, ").],\"'&;:")
			if !strings.HasPrefix(decoded, "kb-images/") || strings.Contains(decoded, "..") {
				continue
			}
			if _, ok := seen[decoded]; !ok {
				seen[decoded] = struct{}{}
				out = append(out, decoded)
			}
		}
	}
	return out
}

func (s *Server) gcStoragePrefix(ctx context.Context, prefix string) int {
	if s.registry == nil || s.registry.Storage == nil || strings.TrimSpace(prefix) == "" {
		return 0
	}
	items, err := s.registry.Storage.List(ctx, prefix, 500)
	if err != nil {
		return 0
	}
	deleted := 0
	for _, it := range items {
		if it.Key != "" && s.registry.Storage.Delete(ctx, it.Key) == nil {
			deleted++
		}
	}
	return deleted
}

func (s *Server) gcKBDocumentObjects(ctx context.Context, kbID, docID, objKey string, extraKeys ...string) int {
	if s.registry == nil || s.registry.Storage == nil {
		return 0
	}
	gc := 0
	seen := make(map[string]bool, 1+len(extraKeys))
	deleteKey := func(k string) {
		k = strings.TrimSpace(k)
		if k == "" || seen[k] || strings.Contains(k, "..") {
			return
		}
		seen[k] = true
		if s.registry.Storage.Delete(ctx, k) == nil {
			gc++
		}
	}
	deleteKey(objKey)
	for _, k := range extraKeys {
		deleteKey(k)
	}
	if kbID != "" && docID != "" {
		gc += s.gcStoragePrefix(ctx, fmt.Sprintf("kb-images/%s/%s/", kbID, docID))
	}
	return gc
}

// ==================== 1. FULL KB SETTINGS UPDATE & DELETE ====================

func (s *Server) handleUpdateKB(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccessKB(r.Context(), id) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库配置"})
		return
	}
	var body struct {
		Name                  string          `json:"name"`
		Description           string          `json:"description"`
		KBType                string          `json:"kb_type"`
		AllowedDeptIDs        []string        `json:"allowed_dept_ids"`
		ParserDriver          string          `json:"parser_driver"`
		EmbeddingDriver       string          `json:"embedding_driver"`
		EmbeddingModel        string          `json:"embedding_model"`
		ChunkSize             int             `json:"chunk_size"`
		ChunkOverlap          int             `json:"chunk_overlap"`
		RetrievalMode         string          `json:"retrieval_mode"`
		VectorWeight          float64         `json:"vector_weight"`
		KeywordWeight         float64         `json:"keyword_weight"`
		SimilarityThreshold   float64         `json:"similarity_threshold"`
		RerankEnabled         bool            `json:"rerank_enabled"`
		MMREnabled            bool            `json:"mmr_enabled"`
		MMRLambda             float64         `json:"mmr_lambda"`
		FAQScoreBoost         float64         `json:"faq_score_boost"`
		ExternalDatasetID     string          `json:"external_dataset_id"`
		IndexRAG              *bool           `json:"index_rag"`
		IndexWiki             *bool           `json:"index_wiki"`
		EmbeddingModelID      *string         `json:"embedding_model_id"`
		LLMModelID            *string         `json:"llm_model_id"`
		RerankModelID         *string         `json:"rerank_model_id"`
		VLMModelID            *string         `json:"vlm_model_id"`
		ASRModelID            *string         `json:"asr_model_id"`
		ParserEngineRules     json.RawMessage `json:"parser_engine_rules"`
		ChunkingConfig        json.RawMessage `json:"chunking_config"`
		ImageProcessingConfig json.RawMessage `json:"image_processing_config"`
		AudioProcessingConfig json.RawMessage `json:"audio_processing_config"`
		GraphConfig           json.RawMessage `json:"graph_config"`
		AdvancedConfig        json.RawMessage `json:"advanced_config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.ChunkSize < 100 {
		body.ChunkSize = 600
	}
	if body.ChunkOverlap < 0 {
		body.ChunkOverlap = 100
	}
	if body.RetrievalMode == "" {
		body.RetrievalMode = "hybrid"
	}
	if body.KBType == "" {
		body.KBType = "document"
	}
	if body.MMRLambda <= 0 || body.MMRLambda > 1 {
		body.MMRLambda = 0.7
	}
	if body.FAQScoreBoost < 1.0 {
		body.FAQScoreBoost = 1.25
	}
	scopedDepts, scopeErr := resolveManagedDeptScope(PrincipalFromContext(r.Context()), body.AllowedDeptIDs)
	if scopeErr != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": scopeErr.Error()})
		return
	}
	body.AllowedDeptIDs = scopedDepts
	_, err := s.store.Pool.Exec(r.Context(), `
		UPDATE knowledge_bases
		SET name=COALESCE(NULLIF($2,''), name),
		    description=$3, kb_type=$4, allowed_dept_ids=$5,
		    parser_driver=COALESCE(NULLIF($6,''), parser_driver),
		    embedding_driver=COALESCE(NULLIF($7,''), embedding_driver),
		    embedding_model=COALESCE(NULLIF($8,''), embedding_model),
		    chunk_size=$9, chunk_overlap=$10, retrieval_mode=$11,
		    vector_weight=$12, keyword_weight=$13, similarity_threshold=$14,
		    rerank_enabled=$15, mmr_enabled=$16, mmr_lambda=$17,
		    faq_score_boost=$18, external_dataset_id=$19,
		    index_rag=COALESCE($20, index_rag),
		    index_wiki=COALESCE($21, index_wiki),
		    embedding_model_id=COALESCE($22, embedding_model_id),
		    llm_model_id=COALESCE($23, llm_model_id),
		    rerank_model_id=COALESCE($24, rerank_model_id),
		    vlm_model_id=COALESCE($25, vlm_model_id),
		    asr_model_id=COALESCE($26, asr_model_id),
		    parser_engine_rules=CASE WHEN $27::text <> '' THEN $27::jsonb ELSE parser_engine_rules END,
		    chunking_config=CASE WHEN $28::text <> '' THEN $28::jsonb ELSE chunking_config END,
		    image_processing_config=CASE WHEN $29::text <> '' THEN $29::jsonb ELSE image_processing_config END,
		    audio_processing_config=CASE WHEN $30::text <> '' THEN $30::jsonb ELSE audio_processing_config END,
		    graph_config=CASE WHEN $31::text <> '' THEN $31::jsonb ELSE graph_config END,
		    advanced_config=CASE WHEN $32::text <> '' THEN $32::jsonb ELSE advanced_config END
		WHERE id=$1
	`, id, body.Name, body.Description, body.KBType, body.AllowedDeptIDs,
		body.ParserDriver, body.EmbeddingDriver, body.EmbeddingModel,
		body.ChunkSize, body.ChunkOverlap, body.RetrievalMode,
		body.VectorWeight, body.KeywordWeight, body.SimilarityThreshold,
		body.RerankEnabled, body.MMREnabled, body.MMRLambda,
		body.FAQScoreBoost, body.ExternalDatasetID,
		body.IndexRAG, body.IndexWiki, body.EmbeddingModelID, body.LLMModelID, body.RerankModelID, body.VLMModelID, body.ASRModelID,
		strings.TrimSpace(string(body.ParserEngineRules)),
		strings.TrimSpace(string(body.ChunkingConfig)),
		strings.TrimSpace(string(body.ImageProcessingConfig)),
		strings.TrimSpace(string(body.AudioProcessingConfig)),
		strings.TrimSpace(string(body.GraphConfig)),
		strings.TrimSpace(string(body.AdvancedConfig)))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_kb_settings", "knowledge_base", id, map[string]any{
		"chunk_size": body.ChunkSize, "retrieval_mode": body.RetrievalMode, "rerank": body.RerankEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "status": "updated"})
}

func (s *Server) handleDeleteKB(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.canAccessKB(r.Context(), id) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库"})
		return
	}
	// Collect stored document object keys & embedded kb-images/... refs before cascade delete
	var objKeys []string
	if rows, err := s.store.Pool.Query(r.Context(), `SELECT COALESCE(object_key,''), COALESCE(raw_markdown,'') FROM kb_documents WHERE kb_id=$1`, id); err == nil {
		for rows.Next() {
			var k, rawMD string
			if rows.Scan(&k, &rawMD) == nil {
				if k != "" {
					objKeys = append(objKeys, k)
				}
				objKeys = append(objKeys, extractKBImageStorageKeys(rawMD)...)
			}
		}
		rows.Close()
	}
	if rows, err := s.store.Pool.Query(r.Context(), `SELECT DISTINCT COALESCE(image_object_key,'') FROM kb_chunks WHERE kb_id=$1 AND COALESCE(image_object_key,'') <> ''`, id); err == nil {
		for rows.Next() {
			var imgKey string
			if rows.Scan(&imgKey) == nil && imgKey != "" {
				objKeys = append(objKeys, imgKey)
			}
		}
		rows.Close()
	}
	// Delete companion KB-backed wiki spaces before deleting the KB so the FK's
	// ON DELETE SET NULL never leaves orphaned wiki spaces/pages polluting RAG search.
	var wikiDeleted int64
	if tag, err := s.store.Pool.Exec(r.Context(), `DELETE FROM wiki_spaces WHERE source_type='kb' AND kb_id=$1`, id); err == nil {
		wikiDeleted = tag.RowsAffected()
	}
	if _, err := s.store.Pool.Exec(r.Context(), `DELETE FROM knowledge_bases WHERE id=$1`, id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	gcCount := 0
	if s.registry != nil && s.registry.Storage != nil {
		seen := make(map[string]bool, len(objKeys))
		for _, k := range objKeys {
			if !seen[k] && s.registry.Storage.Delete(r.Context(), k) == nil {
				seen[k] = true
				gcCount++
			}
		}
		gcCount += s.gcStoragePrefix(r.Context(), fmt.Sprintf("kb-docs/%s/", id))
		gcCount += s.gcStoragePrefix(r.Context(), fmt.Sprintf("kb-images/%s/", id))
	}
	s.audit(r.Context(), r, "delete_kb", "knowledge_base", id, map[string]any{"object_gc_count": gcCount, "wiki_deleted": wikiDeleted})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id, "object_gc_count": gcCount, "wiki_deleted": wikiDeleted})
}

// ==================== 2. DOCUMENTS & CHUNKS MANAGEMENT ====================

func (s *Server) handleListKBDocs(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权访问该知识库文档列表"})
		return
	}
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT d.id, d.kb_id, d.filename, COALESCE(d.doc_type,'document'), d.parser_used,
		       COALESCE(d.parser_trace,'{}'::jsonb),
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id) AS chunk_cnt,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id AND c.embedding IS NOT NULL) AS vec_cnt,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id AND COALESCE(c.chunk_type,'text') = 'parent') AS parent_cnt,
		       COALESCE(d.char_count, length(d.raw_markdown)), COALESCE(d.summary,''), COALESCE(d.headings,'[]'::jsonb),
		       COALESCE(d.tags,'{}'), COALESCE(d.source_url,''), COALESCE(d.custom_separator,''),
		       COALESCE(d.object_key,''), COALESCE(d.object_size,0), COALESCE(d.storage_provider,''),
		       COALESCE(d.owner_name,''), d.review_due_at, d.last_reviewed_at,
		       d.status, d.created_at
		FROM kb_documents d
		WHERE d.kb_id=$1
		ORDER BY d.created_at DESC
	`, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, kID, fn, dt, parser, sum, srcURL, customSep, objKey, objProv, ownerName, st string
		var cCnt, vCnt, pCnt, chars int
		var objSize int64
		var traceRaw, hRaw json.RawMessage
		var tags []string
		var reviewDue, lastRev *time.Time
		var ts time.Time
		if rows.Scan(&id, &kID, &fn, &dt, &parser, &traceRaw, &cCnt, &vCnt, &pCnt, &chars, &sum, &hRaw, &tags, &srcURL, &customSep, &objKey, &objSize, &objProv, &ownerName, &reviewDue, &lastRev, &st, &ts) == nil {
			item := map[string]any{
				"id": id, "kb_id": kID, "filename": fn, "doc_type": dt, "parser_used": parser, "parser_trace": traceRaw,
				"chunk_count": cCnt, "vector_count": vCnt, "parent_chunk_count": pCnt, "char_count": chars,
				"summary": sum, "headings": hRaw, "tags": nonNilSlice(tags),
				"source_url": srcURL, "custom_separator": customSep,
				"object_key": objKey, "object_size": objSize, "storage_provider": objProv,
				"owner_name": ownerName, "status": st, "created_at": ts,
			}
			if reviewDue != nil {
				item["review_due_at"] = reviewDue.Format(time.RFC3339)
			}
			if lastRev != nil {
				item["last_reviewed_at"] = lastRev.Format(time.RFC3339)
			}
			items = append(items, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleGetKBDocument(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	docID := r.PathValue("docId")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库文档"})
		return
	}
	var id, kID, fn, dt, parser, rawMD, sum, srcURL, customSep, objKey, objProv, ownerName, st string
	var cCnt, vCnt, pCnt, chars int
	var objSize int64
	var traceRaw, hRaw json.RawMessage
	var tags []string
	var reviewDue, lastRev *time.Time
	var ts time.Time
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT d.id, d.kb_id, d.filename, COALESCE(d.doc_type,'document'), d.parser_used,
		       COALESCE(d.parser_trace,'{}'::jsonb),
		       COALESCE(d.raw_markdown,''),
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id) AS chunk_cnt,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id AND c.embedding IS NOT NULL) AS vec_cnt,
		       (SELECT COUNT(*) FROM kb_chunks c WHERE c.doc_id = d.id AND COALESCE(c.chunk_type,'text') = 'parent') AS parent_cnt,
		       COALESCE(d.char_count, length(d.raw_markdown)), COALESCE(d.summary,''), COALESCE(d.headings,'[]'::jsonb),
		       COALESCE(d.tags,'{}'), COALESCE(d.source_url,''), COALESCE(d.custom_separator,''),
		       COALESCE(d.object_key,''), COALESCE(d.object_size,0), COALESCE(d.storage_provider,''),
		       COALESCE(d.owner_name,''), d.review_due_at, d.last_reviewed_at,
		       d.status, d.created_at
		FROM kb_documents d
		WHERE d.id=$1 AND d.kb_id=$2
	`, docID, kbID).Scan(&id, &kID, &fn, &dt, &parser, &traceRaw, &rawMD, &cCnt, &vCnt, &pCnt, &chars, &sum, &hRaw, &tags, &srcURL, &customSep, &objKey, &objSize, &objProv, &ownerName, &reviewDue, &lastRev, &st, &ts)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "document not found"})
		return
	}

	images := make([]map[string]any, 0)
	if irows, ierr := s.store.Pool.Query(r.Context(), `
		SELECT id, chunk_index, COALESCE(heading_path,''), COALESCE(image_url,''), content
		FROM kb_chunks
		WHERE doc_id=$1 AND COALESCE(image_url,'') <> ''
		ORDER BY chunk_index ASC
		LIMIT 40
	`, docID); ierr == nil {
		for irows.Next() {
			var cid, hp, iurl, capText string
			var cidx int
			if irows.Scan(&cid, &cidx, &hp, &iurl, &capText) == nil {
				images = append(images, map[string]any{
					"chunk_id": cid, "chunk_index": cidx, "heading_path": hp,
					"image_url": iurl, "caption": capText,
				})
			}
		}
		irows.Close()
	}

	out := map[string]any{
		"id": id, "kb_id": kID, "filename": fn, "doc_type": dt, "parser_used": parser, "parser_trace": traceRaw,
		"raw_markdown": rawMD, "chunk_count": cCnt, "vector_count": vCnt, "parent_chunk_count": pCnt, "char_count": chars,
		"summary": sum, "headings": hRaw, "tags": nonNilSlice(tags),
		"source_url": srcURL, "custom_separator": customSep,
		"object_key": objKey, "object_size": objSize, "storage_provider": objProv,
		"owner_name": ownerName, "status": st, "created_at": ts, "images": images,
	}
	if reviewDue != nil {
		out["review_due_at"] = reviewDue.Format(time.RFC3339)
	}
	if lastRev != nil {
		out["last_reviewed_at"] = lastRev.Format(time.RFC3339)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleDeleteKBDoc(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库文档"})
		return
	}
	docID := r.PathValue("docId")
	var objKey, rawMD string
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(object_key,''), COALESCE(raw_markdown,'') FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID).Scan(&objKey, &rawMD)
	extraKeys := extractKBImageStorageKeys(rawMD)
	if rows, err := s.store.Pool.Query(r.Context(), `SELECT DISTINCT COALESCE(image_object_key,'') FROM kb_chunks WHERE doc_id=$1 AND kb_id=$2 AND COALESCE(image_object_key,'') <> ''`, docID, kbID); err == nil {
		for rows.Next() {
			var imgKey string
			if rows.Scan(&imgKey) == nil && imgKey != "" {
				extraKeys = append(extraKeys, imgKey)
			}
		}
		rows.Close()
	}
	_, err := s.store.Pool.Exec(r.Context(), `DELETE FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	gcCount := s.gcKBDocumentObjects(r.Context(), kbID, docID, objKey, extraKeys...)
	s.audit(r.Context(), r, "delete_kb_doc", "kb_document", docID, map[string]any{"kb_id": kbID, "object_gc_count": gcCount})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": docID, "object_gc_count": gcCount})
}

func (s *Server) handleListDocChunks(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权查看该知识库切片"})
		return
	}
	docID := r.PathValue("docId")
	rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, doc_id, chunk_index, COALESCE(heading_path,''),
		       COALESCE(chunk_type,'text'), COALESCE(parent_chunk_id,''), COALESCE(image_url,''), COALESCE(context_header,''),
		       content, (embedding IS NOT NULL) AS has_vector, COALESCE(metadata,'{}'::jsonb), enabled, created_at
		FROM kb_chunks
		WHERE doc_id=$1 AND kb_id=$2
		ORDER BY chunk_index ASC
	`, docID, kbID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, kID, dID, hp, cType, pID, imgURL, ctxHdr, content string
		var idx int
		var hasVec, enabled bool
		var meta json.RawMessage
		var ts time.Time
		if rows.Scan(&id, &kID, &dID, &idx, &hp, &cType, &pID, &imgURL, &ctxHdr, &content, &hasVec, &meta, &enabled, &ts) == nil {
			items = append(items, map[string]any{
				"id": id, "kb_id": kID, "doc_id": dID, "chunk_index": idx,
				"heading_path": hp, "chunk_type": cType, "parent_chunk_id": pID,
				"image_url": imgURL, "context_header": ctxHdr,
				"content": content, "char_count": len([]rune(content)),
				"has_vector": hasVec, "metadata": meta, "enabled": enabled, "created_at": ts,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

// handleCreateDocChunk lets KB admins manually append a supplementary chunk to an existing document
// and immediately embeds it with the KB's active 1024d embedding model (WeKnora Chunk Studio).
func (s *Server) handleCreateDocChunk(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库补充切片"})
		return
	}
	docID := strings.TrimSpace(r.PathValue("docId"))
	var docExists int
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT 1 FROM kb_documents WHERE id=$1 AND kb_id=$2`, docID, kbID).Scan(&docExists); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "目标文档不存在或不属于当前知识库"})
		return
	}
	var body struct {
		HeadingPath string `json:"heading_path"`
		Content     string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	content := strings.TrimSpace(body.Content)
	if content == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "切片正文不能为空"})
		return
	}
	if len([]rune(content)) > 8000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单条补充切片不能超过 8000 字"})
		return
	}
	heading := strings.TrimSpace(body.HeadingPath)
	if len([]rune(heading)) > 200 {
		heading = string([]rune(heading)[:200])
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	var nextIdx int
	_ = s.store.Pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(chunk_index), -1) + 1 FROM kb_chunks WHERE doc_id=$1`, docID).Scan(&nextIdx)
	chunkID := "chk-man-" + uuid.NewString()[:8]
	if _, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, heading_path, chunk_type, content, metadata, enabled)
		VALUES ($1,$2,$3,$4,$5,'text',$6,'{"manual":true}'::jsonb,TRUE)
	`, chunkID, kbID, docID, nextIdx, heading, content); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "写入切片失败: " + err.Error()})
		return
	}
	if err := pgk.UpdateChunkContent(r.Context(), chunkID, content, true); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "计算切片向量失败: " + err.Error()})
		return
	}
	_, _ = s.store.Pool.Exec(r.Context(), `
		UPDATE kb_documents
		SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1)
		WHERE id=$1
	`, docID)
	s.audit(r.Context(), r, "create_kb_chunk", "kb_chunk", chunkID, map[string]any{
		"kb_id": kbID, "doc_id": docID, "chunk_index": nextIdx, "chars": len([]rune(content)),
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":           chunkID,
		"kb_id":        kbID,
		"doc_id":       docID,
		"chunk_index":  nextIdx,
		"heading_path": heading,
		"chunk_type":   "text",
		"content":      content,
		"char_count":   len([]rune(content)),
		"has_vector":   true,
		"enabled":      true,
	})
}

func (s *Server) handleUpdateChunk(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权修改该知识库切片"})
		return
	}
	chunkID := r.PathValue("chunkId")
	var exists int
	if err := s.store.Pool.QueryRow(r.Context(), `SELECT 1 FROM kb_chunks WHERE id=$1 AND kb_id=$2`, chunkID, kbID).Scan(&exists); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "切片不存在或不属于当前知识库"})
		return
	}
	var body struct {
		Content string `json:"content"`
		Enabled *bool  `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	en := true
	if body.Enabled != nil {
		en = *body.Enabled
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	if err := pgk.UpdateChunkContent(r.Context(), chunkID, body.Content, en); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_kb_chunk", "kb_chunk", chunkID, map[string]any{"kb_id": kbID, "enabled": en})
	writeJSON(w, http.StatusOK, map[string]any{"id": chunkID, "status": "updated"})
}

func (s *Server) handleDeleteChunk(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权删除该知识库切片"})
		return
	}
	chunkID := r.PathValue("chunkId")
	var docID string
	_ = s.store.Pool.QueryRow(r.Context(), `DELETE FROM kb_chunks WHERE id=$1 AND kb_id=$2 RETURNING doc_id`, chunkID, kbID).Scan(&docID)
	if docID != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=(SELECT COUNT(*) FROM kb_chunks WHERE doc_id=$1) WHERE id=$1`, docID)
	}
	s.audit(r.Context(), r, "delete_kb_chunk", "kb_chunk", chunkID, map[string]any{"kb_id": kbID})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": chunkID})
}

// ==================== 3. FAQ IMPORT & LIVE CHUNK DEBUGGER ====================

func (s *Server) handleImportFAQ(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库导入 FAQ"})
		return
	}
	var body struct {
		Filename string            `json:"filename"`
		RawText  string            `json:"raw_text"`
		Pairs    []drivers.FAQPair `json:"pairs"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	pairs := body.Pairs
	if len(pairs) == 0 && strings.TrimSpace(body.RawText) != "" {
		pairs = drivers.ParseFAQText(body.RawText)
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	docID, cnt, err := pgk.ImportFAQ(r.Context(), kbID, body.Filename, pairs)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "import_kb_faq", "kb_document", docID, map[string]any{"kb_id": kbID, "count": cnt})
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": docID, "kb_id": kbID, "count": cnt,
		"message": fmt.Sprintf("成功导入 %d 条企业 FAQ 问答并完成 1024 维向量化", cnt),
	})
}

// handleChunkPreview powers the WeKnora-style real-time multi-strategy + parent-child chunking debugger.
func (s *Server) handleChunkPreview(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Filename            string   `json:"filename"`
		Content             string   `json:"content"`
		Strategy            string   `json:"strategy"`
		ChunkSize           int      `json:"chunk_size"`
		ChunkOverlap        int      `json:"chunk_overlap"`
		Separators          []string `json:"separators"`
		EnableParentChild   bool     `json:"enable_parent_child"`
		ParentChunkSize     int      `json:"parent_chunk_size"`
		ChildChunkSize      int      `json:"child_chunk_size"`
		PreserveTables      *bool    `json:"preserve_tables"`
		EnableContextPrefix *bool    `json:"enable_context_prefix"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Content) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "content is required"})
		return
	}
	if body.Filename == "" {
		body.Filename = "示例文档.md"
	}
	preserve := true
	if body.PreserveTables != nil {
		preserve = *body.PreserveTables
	}
	ctxPref := true
	if body.EnableContextPrefix != nil {
		ctxPref = *body.EnableContextPrefix
	}
	units := drivers.NewAdaptiveChunker().Split(body.Content, core.ChunkingOptions{
		Strategy:            body.Strategy,
		ChunkSize:           body.ChunkSize,
		ChunkOverlap:        body.ChunkOverlap,
		Separators:          body.Separators,
		EnableParentChild:   body.EnableParentChild,
		ParentChunkSize:     body.ParentChunkSize,
		ChildChunkSize:      body.ChildChunkSize,
		PreserveTables:      preserve,
		EnableContextPrefix: ctxPref,
		DocTitle:            body.Filename,
	})
	_, headings, summary := drivers.ChunkMarkdownHeaderAware(body.Filename, body.Content, max(body.ChunkSize, 600), max(body.ChunkOverlap, 0))
	writeJSON(w, http.StatusOK, map[string]any{
		"chunks":   units,
		"headings": headings,
		"summary":  summary,
		"count":    len(units),
	})
}

func (s *Server) handleRecommendGraphTags(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"entity_types":   []string{"组织/部门", "人物/角色", "制度/规范", "流程/审批", "金额/标准", "系统/工具"},
			"relation_types": []string{"属于", "负责", "审批", "适用于", "限制", "触发"},
		})
		return
	}
	ents, rels := pgk.GenerateDomainGraphTags(r.Context(), body.Name, body.Description)
	writeJSON(w, http.StatusOK, map[string]any{
		"entity_types":   ents,
		"relation_types": rels,
	})
}

// ==================== 4. GLOBAL RERANK & RAGFLOW PLUGINS ====================

func (s *Server) handleGetRAGPlugins(w http.ResponseWriter, r *http.Request) {
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	rDec, _ := s.vault.Decrypt(cfg.RerankAPIKeyEncrypted)
	rfDec, _ := s.vault.Decrypt(cfg.RAGFlowAPIKeyEncrypted)
	writeJSON(w, http.StatusOK, map[string]any{
		"rerank_enabled":             cfg.RerankEnabled,
		"rerank_base_url":            cfg.RerankBaseURL,
		"rerank_model":               cfg.RerankModel,
		"rerank_has_key":             rDec != "",
		"rerank_masked_key":          crypto.Mask(rDec),
		"ragflow_enabled":            cfg.RAGFlowEnabled,
		"ragflow_base_url":           cfg.RAGFlowBaseURL,
		"ragflow_has_key":            rfDec != "",
		"ragflow_masked_key":         crypto.Mask(rfDec),
		"ragflow_default_dataset_id": cfg.RAGFlowDefaultDataset,
	})
}

func (s *Server) handleUpdateRAGPlugins(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RerankEnabled         bool   `json:"rerank_enabled"`
		RerankBaseURL         string `json:"rerank_base_url"`
		RerankModel           string `json:"rerank_model"`
		RerankAPIKey          string `json:"rerank_api_key"`
		RAGFlowEnabled        bool   `json:"ragflow_enabled"`
		RAGFlowBaseURL        string `json:"ragflow_base_url"`
		RAGFlowAPIKey         string `json:"ragflow_api_key"`
		RAGFlowDefaultDataset string `json:"ragflow_default_dataset_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cur := pgk.LoadRAGPluginSettings(r.Context())
	cur.RerankEnabled = body.RerankEnabled
	if body.RerankBaseURL != "" {
		if err := security.ValidateServiceEndpointURL(body.RerankBaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		cur.RerankBaseURL = body.RerankBaseURL
	}
	if body.RerankModel != "" {
		cur.RerankModel = body.RerankModel
	}
	if body.RerankAPIKey != "" {
		cur.RerankAPIKeyEncrypted, _ = s.vault.Encrypt(body.RerankAPIKey)
	}
	cur.RAGFlowEnabled = body.RAGFlowEnabled
	if body.RAGFlowBaseURL != "" {
		if err := security.ValidateServiceEndpointURL(body.RAGFlowBaseURL); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		cur.RAGFlowBaseURL = body.RAGFlowBaseURL
	}
	if body.RAGFlowAPIKey != "" {
		cur.RAGFlowAPIKeyEncrypted, _ = s.vault.Encrypt(body.RAGFlowAPIKey)
	}
	cur.RAGFlowDefaultDataset = body.RAGFlowDefaultDataset

	b, _ := json.Marshal(cur)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('rag_plugins', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(b))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.audit(r.Context(), r, "update_rag_plugins", "system_settings", "rag_plugins", map[string]any{
		"rerank_enabled": cur.RerankEnabled, "ragflow_enabled": cur.RAGFlowEnabled,
	})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved"})
}

func (s *Server) handleTestRerank(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BaseURL string `json:"rerank_base_url"`
		Model   string `json:"rerank_model"`
		APIKey  string `json:"rerank_api_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	reqURL := strings.TrimSpace(body.BaseURL)
	savedURL := strings.TrimSpace(cfg.RerankBaseURL)
	targetURL := reqURL
	if targetURL == "" {
		targetURL = savedURL
	}
	modelName := body.Model
	if modelName == "" {
		modelName = cfg.RerankModel
	}
	key := strings.TrimSpace(body.APIKey)
	// Never send saved enterprise secret to a different caller-supplied BaseURL (prevents credential exfiltration).
	if key == "" && sameServiceBaseURL(reqURL, savedURL) {
		key, _ = s.vault.Decrypt(cfg.RerankAPIKeyEncrypted)
	}
	if key == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "请先填入 Rerank API Key（更改服务地址时需重新输入 API Key）"})
		return
	}
	if err := security.ValidateServiceEndpointURL(targetURL); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	reranker := &drivers.ExternalReranker{BaseURL: targetURL, APIKey: key, Model: modelName}
	start := time.Now()
	res, err := reranker.Rerank(r.Context(), "北京出差住宿标准", []drivers.RankedHit{
		{ChunkID: "t1", Content: "一线城市北上广深出差住宿上限 550 元/晚"},
		{ChunkID: "t2", Content: "办公室 WiFi 密码请找 IT 申请"},
	}, 2)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if len(res) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": false, "latency_ms": time.Since(start).Milliseconds(),
			"error": "Rerank 服务返回空结果列表，请检查模型名称与接口协议是否兼容",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "latency_ms": time.Since(start).Milliseconds(),
		"top_score": res[0].RerankScore, "message": fmt.Sprintf("Rerank 连通成功，首条相关分 %.3f", res[0].RerankScore),
	})
}

func sameServiceBaseURL(reqURL, savedURL string) bool {
	reqTrim := strings.TrimSpace(reqURL)
	savedTrim := strings.TrimSpace(savedURL)
	if savedTrim == "" {
		return false
	}
	if reqTrim == "" {
		return true
	}
	ru, err1 := url.Parse(reqTrim)
	su, err2 := url.Parse(savedTrim)
	if err1 != nil || err2 != nil {
		return strings.TrimRight(reqTrim, "/") == strings.TrimRight(savedTrim, "/")
	}
	return strings.EqualFold(ru.Scheme, su.Scheme) &&
		strings.EqualFold(ru.Host, su.Host) &&
		strings.TrimRight(ru.Path, "/") == strings.TrimRight(su.Path, "/") &&
		ru.RawQuery == su.RawQuery
}

func (s *Server) handleTestRAGFlow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BaseURL string `json:"ragflow_base_url"`
		APIKey  string `json:"ragflow_api_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	pgk, _ := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	cfg := pgk.LoadRAGPluginSettings(r.Context())
	reqURL := strings.TrimSpace(body.BaseURL)
	savedURL := strings.TrimSpace(cfg.RAGFlowBaseURL)
	targetURL := reqURL
	if targetURL == "" {
		targetURL = savedURL
	}
	key := strings.TrimSpace(body.APIKey)
	// Never send saved enterprise secret to a different caller-supplied BaseURL.
	if key == "" && sameServiceBaseURL(reqURL, savedURL) {
		key, _ = s.vault.Decrypt(cfg.RAGFlowAPIKeyEncrypted)
	}
	if key == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "请先填入 RAGFlow API Key（更改服务地址时需重新输入 API Key）", "datasets": []any{}})
		return
	}
	if err := security.ValidateServiceEndpointURL(targetURL); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "datasets": []any{}})
		return
	}
	ds, err := drivers.NewRAGFlowClient(targetURL, key).ListDatasets(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "datasets": []any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "datasets": ds, "count": len(ds),
		"message": fmt.Sprintf("RAGFlow 连接成功，发现 %d 个知识库 Dataset", len(ds)),
	})
}
