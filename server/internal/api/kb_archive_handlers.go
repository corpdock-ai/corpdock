package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

// canAccessKB verifies department-scoped RBAC before returning any single-KB documents, chunks, FAQ, graph, or archive.
func (s *Server) canAccessKB(ctx context.Context, kbID string) bool {
	p := PrincipalFromContext(ctx)
	if p.IsSuperAdmin() || s.store == nil {
		return true
	}
	var allowed bool
	err := s.store.Pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM knowledge_bases
			WHERE id=$1 AND allowed_dept_ids && $2::text[]
		)
	`, kbID, p.DeptChain).Scan(&allowed)
	return err == nil && allowed
}

func safeArchiveName(name string) string {
	base := filepath.Base(strings.TrimSpace(name))
	base = strings.ReplaceAll(base, "..", "_")
	base = strings.ReplaceAll(base, "/", "_")
	base = strings.ReplaceAll(base, "\\", "_")
	if base == "" || base == "." {
		base = "document"
	}
	return base
}

// handleExportKBZip exports a portable ZIP backup containing manifest.json, all Markdown documents,
// structured FAQ entries, and extracted 2-Hop Knowledge Graph entities/relations.
func (s *Server) handleExportKBZip(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权导出该知识库"})
		return
	}

	var name, desc, kbType, retrievalMode string
	var allowedDepts []string
	var chunkSize, chunkOverlap int
	err := s.store.Pool.QueryRow(r.Context(), `
		SELECT name, COALESCE(description,''), COALESCE(kb_type,'document'), COALESCE(allowed_dept_ids,'{dept-root}'),
		       COALESCE(chunk_size,600), COALESCE(chunk_overlap,100), COALESCE(retrieval_mode,'hybrid')
		FROM knowledge_bases WHERE id=$1
	`, kbID).Scan(&name, &desc, &kbType, &allowedDepts, &chunkSize, &chunkOverlap, &retrievalMode)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "knowledge base not found"})
		return
	}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	// 1. Export all non-FAQ Markdown documents
	docCount := 0
	usedNames := map[string]int{}
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, filename, source_path, COALESCE(raw_markdown,''), COALESCE(doc_type,'document')
		FROM kb_documents WHERE kb_id=$1 ORDER BY created_at ASC
	`, kbID); err == nil {
		for rows.Next() {
			var did, fn, sourcePath, md, dt string
			if rows.Scan(&did, &fn, &sourcePath, &md, &dt) != nil || dt == "faq" || strings.TrimSpace(md) == "" {
				continue
			}
			clean := safeArchiveName(fn)
			if normalized, err := normalizeKBSourcePath(sourcePath, fn); err == nil && normalized != "" {
				clean = normalized
			}
			if !strings.HasSuffix(strings.ToLower(clean), ".md") && !strings.HasSuffix(strings.ToLower(clean), ".txt") {
				clean += ".md"
			}
			base := clean
			for suffix := 2; usedNames[clean] > 0; suffix++ {
				ext := path.Ext(base)
				clean = fmt.Sprintf("%s_%d%s", strings.TrimSuffix(base, ext), suffix, ext)
			}
			usedNames[clean]++
			if f, err := zw.Create("documents/" + clean); err == nil {
				_, _ = f.Write([]byte(md))
				docCount++
			}
		}
		rows.Close()
	}

	// 2. Export structured FAQ entries
	faqItems := make([]map[string]any, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT c.id, c.content, COALESCE(c.metadata,'{}'::jsonb), COALESCE(c.tag_name,'未分类'), c.enabled
		FROM kb_chunks c
		JOIN kb_documents d ON d.id = c.doc_id
		WHERE c.kb_id=$1 AND (d.doc_type='faq' OR (c.metadata->>'doc_type')='faq')
		ORDER BY c.created_at ASC
	`, kbID); err == nil {
		for rows.Next() {
			var cid, content, tagName string
			var metaRaw json.RawMessage
			var en bool
			if rows.Scan(&cid, &content, &metaRaw, &tagName, &en) != nil {
				continue
			}
			var meta map[string]any
			_ = json.Unmarshal(metaRaw, &meta)
			faqItems = append(faqItems, map[string]any{
				"id":                 cid,
				"standard_question":  strFromMap(meta, "standard_question"),
				"similar_questions":  strSliceFromMap(meta, "similar_questions"),
				"negative_questions": strSliceFromMap(meta, "negative_questions"),
				"answers":            strSliceFromMap(meta, "answers"),
				"tag_name":           tagName,
				"enabled":            en,
				"content":            content,
			})
		}
		rows.Close()
	}
	if len(faqItems) > 0 {
		if f, err := zw.Create("faq/faq_entries.json"); err == nil {
			b, _ := json.MarshalIndent(faqItems, "", "  ")
			_, _ = f.Write(b)
		}
	}

	// 3. Export 2-Hop Knowledge Graph entities & relations
	entities := make([]drivers.KGEntityV11, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, COALESCE(doc_id,''), name, entity_type, description, COALESCE(aliases,'{}'), COALESCE(weight,1.0)
		FROM kb_entities WHERE kb_id=$1 ORDER BY weight DESC, name ASC LIMIT 500
	`, kbID); err == nil {
		for rows.Next() {
			var e drivers.KGEntityV11
			if rows.Scan(&e.ID, &e.KBID, &e.DocID, &e.Name, &e.EntityType, &e.Description, &e.Aliases, &e.Weight) == nil {
				entities = append(entities, e)
			}
		}
		rows.Close()
	}
	relations := make([]drivers.KGRelationV11, 0)
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT id, kb_id, COALESCE(doc_id,''), source_entity, relation, target_entity, evidence, COALESCE(weight,1.0)
		FROM kb_relations WHERE kb_id=$1 ORDER BY weight DESC LIMIT 800
	`, kbID); err == nil {
		for rows.Next() {
			var rel drivers.KGRelationV11
			if rows.Scan(&rel.ID, &rel.KBID, &rel.DocID, &rel.SourceEntity, &rel.Relation, &rel.TargetEntity, &rel.Evidence, &rel.Weight) == nil {
				relations = append(relations, rel)
			}
		}
		rows.Close()
	}
	if len(entities) > 0 || len(relations) > 0 {
		if f, err := zw.Create("graph/knowledge_graph.json"); err == nil {
			b, _ := json.MarshalIndent(map[string]any{"entities": entities, "relations": relations}, "", "  ")
			_, _ = f.Write(b)
		}
	}

	// 4. Write portable manifest.json
	manifest := map[string]any{
		"format":           "corpdock-kb-archive/v1",
		"exported_at":      time.Now().UTC().Format(time.RFC3339),
		"kb_id":            kbID,
		"name":             name,
		"description":      desc,
		"kb_type":          kbType,
		"allowed_dept_ids": allowedDepts,
		"chunk_size":       chunkSize,
		"chunk_overlap":    chunkOverlap,
		"retrieval_mode":   retrievalMode,
		"counts": map[string]int{
			"documents":       docCount,
			"faq_entries":     len(faqItems),
			"graph_entities":  len(entities),
			"graph_relations": len(relations),
		},
	}
	if f, err := zw.Create("manifest.json"); err == nil {
		b, _ := json.MarshalIndent(manifest, "", "  ")
		_, _ = f.Write(b)
	}
	_ = zw.Close()

	s.audit(r.Context(), r, "export_kb_zip", "knowledge_base", kbID, map[string]any{
		"documents": docCount, "faq_entries": len(faqItems), "bytes": buf.Len(),
	})

	dlName := fmt.Sprintf("corpdock-kb-%s-%s.zip", safeArchiveName(kbID), time.Now().Format("20060102"))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", dlName))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

// handleImportKBZip bulk-imports Markdown/TXT files from a ZIP archive (e.g. Obsidian, Notion, or CorpDock backup)
// with strict Zip-Slip sanitization and 16MB / 40-file safety limits.
func (s *Server) handleImportKBZip(w http.ResponseWriter, r *http.Request) {
	kbID := r.PathValue("id")
	if !s.canAccessKB(r.Context(), kbID) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "当前部门无权向该知识库导入文档"})
		return
	}
	pgk, ok := s.registry.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "pgvector engine required"})
		return
	}
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart form (max 16MB)"})
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请上传 .zip 文件（field=file）"})
		return
	}
	defer file.Close()

	rawZip, err := io.ReadAll(io.LimitReader(file, 16<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取 ZIP 失败: " + err.Error()})
		return
	}
	zr, err := zip.NewReader(bytes.NewReader(rawZip), int64(len(rawZip)))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "无效的 ZIP 归档文件: " + err.Error()})
		return
	}

	archiveExport := false
	if manifest, openErr := zr.Open("manifest.json"); openErr == nil {
		var metadata struct {
			Format string `json:"format"`
		}
		archiveExport = json.NewDecoder(io.LimitReader(manifest, 64<<10)).Decode(&metadata) == nil && metadata.Format == "corpdock-kb-archive/v1"
		_ = manifest.Close()
	}

	importedDocs := 0
	totalChunks := 0
	skipped := 0
	var totalDecompressed int64
	const maxKBZipTotalBytes = 32 << 20 // 32 MiB cumulative decompression cap against ZIP bombs
	errs := make([]string, 0)

	for _, f := range zr.File {
		if importedDocs >= 40 {
			skipped++
			continue
		}
		if f.FileInfo().IsDir() {
			continue
		}
		cleanPath := strings.ReplaceAll(f.Name, "\\", "/")
		if archiveExport && strings.HasPrefix(cleanPath, "documents/") {
			cleanPath = strings.TrimPrefix(cleanPath, "documents/")
		}
		fn := path.Base(cleanPath)
		sourcePath, pathErr := normalizeKBSourcePath(cleanPath, fn)
		if pathErr != nil || strings.Contains(cleanPath, "__MACOSX") || strings.HasPrefix(fn, ".") {
			skipped++
			continue
		}
		ext := strings.ToLower(path.Ext(cleanPath))
		if ext != ".md" && ext != ".markdown" && ext != ".txt" {
			skipped++
			continue
		}
		if totalDecompressed >= maxKBZipTotalBytes {
			errs = append(errs, "ZIP 解压总字节数达到 32 MiB 安全上限，已中止后续条目")
			break
		}
		rc, oErr := f.Open()
		if oErr != nil {
			errs = append(errs, f.Name+": "+oErr.Error())
			continue
		}
		remaining := maxKBZipTotalBytes - totalDecompressed
		perFileCap := int64(2 << 20)
		if remaining < perFileCap {
			perFileCap = remaining
		}
		data, rErr := io.ReadAll(io.LimitReader(rc, perFileCap))
		_ = rc.Close()
		totalDecompressed += int64(len(data))
		if rErr != nil || !utf8.Valid(data) || strings.TrimSpace(string(data)) == "" {
			skipped++
			continue
		}
		docID := "doc-" + uuid.NewString()[:8]
		mdText := string(data)
		if _, dErr := s.store.Pool.Exec(r.Context(), `
			INSERT INTO kb_documents (id, kb_id, filename, raw_markdown, parser_used, chunk_count, char_count, status, doc_type, source_path)
			VALUES ($1,$2,$3,$4,'zip-import',0,$5,'indexing','document',$6)
		`, docID, kbID, fn, mdText, len([]rune(mdText)), sourcePath); dErr != nil {
			errs = append(errs, fn+": "+dErr.Error())
			continue
		}
		cnt, iErr := pgk.IndexDocumentV2(r.Context(), kbID, docID, fn, mdText, nil)
		if iErr != nil {
			s.cleanupFailedKBDoc(r.Context(), docID, "")
			errs = append(errs, fn+": "+iErr.Error())
			continue
		}
		_, _ = s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET chunk_count=$2, status='indexed' WHERE id=$1`, docID, cnt)
		importedDocs++
		totalChunks += cnt
	}

	s.audit(r.Context(), r, "import_kb_zip", "knowledge_base", kbID, map[string]any{
		"imported_docs": importedDocs, "total_chunks": totalChunks, "skipped": skipped,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"kb_id":         kbID,
		"imported_docs": importedDocs,
		"total_chunks":  totalChunks,
		"skipped":       skipped,
		"errors":        errs,
		"message":       fmt.Sprintf("ZIP 批量导入完成：成功入库 %d 篇文档（%d 个切片），跳过 %d 项", importedDocs, totalChunks, skipped),
	})
}
