package api

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

type evidenceEntry struct {
	Name string
	Data []byte
}

type memResponseWriter struct {
	hdr  http.Header
	buf  bytes.Buffer
	code int
}

func newMemResponseWriter() *memResponseWriter {
	return &memResponseWriter{hdr: make(http.Header), code: http.StatusOK}
}

func (m *memResponseWriter) Header() http.Header         { return m.hdr }
func (m *memResponseWriter) WriteHeader(statusCode int)  { m.code = statusCode }
func (m *memResponseWriter) Write(b []byte) (int, error) { return m.buf.Write(b) }

// buildComplianceEvidenceZip packages enterprise audit evidence files together with a
// tamper-evident SHA256SUMS.txt manifest for ISO27001 / 等保 / customer security reviews.
func buildComplianceEvidenceZip(entries []evidenceEntry, generatedAt time.Time) ([]byte, error) {
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	var sumLines []string
	sumLines = append(sumLines, fmt.Sprintf("# CorpDock Enterprise Compliance Evidence Pack SHA-256 Checksums"))
	sumLines = append(sumLines, fmt.Sprintf("# Generated: %s", generatedAt.UTC().Format(time.RFC3339)))

	for _, e := range entries {
		h := &zip.FileHeader{
			Name:     e.Name,
			Method:   zip.Deflate,
			Modified: generatedAt,
		}
		fw, err := zw.CreateHeader(h)
		if err != nil {
			_ = zw.Close()
			return nil, err
		}
		if _, err := fw.Write(e.Data); err != nil {
			_ = zw.Close()
			return nil, err
		}
		sum := sha256.Sum256(e.Data)
		sumLines = append(sumLines, fmt.Sprintf("%s  %s", hex.EncodeToString(sum[:]), e.Name))
	}

	manifestBytes := []byte(strings.Join(sumLines, "\n") + "\n")
	mh := &zip.FileHeader{
		Name:     "SHA256SUMS.txt",
		Method:   zip.Deflate,
		Modified: generatedAt,
	}
	mw, err := zw.CreateHeader(mh)
	if err != nil {
		_ = zw.Close()
		return nil, err
	}
	if _, err := mw.Write(manifestBytes); err != nil {
		_ = zw.Close()
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// handleDownloadCompliancePack streams a single tamper-evident ZIP archive containing
// the 7-dimension AI compliance report, 30-day audit log CSV, billing ledger CSV,
// external share links ledger CSV, zero-secret enterprise config backup JSON, and SHA256SUMS.txt.
func (s *Server) handleDownloadCompliancePack(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "导出企业合规举证打包 ZIP 仅限企业超级管理员执行"})
		return
	}

	now := time.Now()
	entries := make([]evidenceEntry, 0, 5)

	// 1. 7-Dim AI Compliance Self-Assessment Report (Markdown)
	compRec := newMemResponseWriter()
	compReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "/api/v1/security/compliance-report", nil)
	s.handleSecurityComplianceReport(compRec, compReq)
	var compObj struct {
		ReportMarkdown string `json:"report_markdown"`
	}
	if compRec.code == http.StatusOK && json.Unmarshal(compRec.buf.Bytes(), &compObj) == nil && compObj.ReportMarkdown != "" {
		entries = append(entries, evidenceEntry{
			Name: "01-ai-compliance-report.md",
			Data: []byte(compObj.ReportMarkdown),
		})
	} else {
		entries = append(entries, evidenceEntry{
			Name: "01-ai-compliance-report.md",
			Data: []byte("# CorpDock 企业 AI 合规报告\n\n生成时间: " + now.Format(time.RFC3339) + "\n"),
		})
	}

	// 2. Audit Log CSV (UTF-8 BOM + OWASP sanitized)
	auditRec := newMemResponseWriter()
	auditReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "/api/v1/audit/export?format=csv", nil)
	s.handleExportAuditLogs(auditRec, auditReq)
	if auditRec.code == http.StatusOK && auditRec.buf.Len() > 0 {
		entries = append(entries, evidenceEntry{
			Name: "02-audit-log-30d.csv",
			Data: auditRec.buf.Bytes(),
		})
	}

	// 3. Billing & Credits Ledger CSV (UTF-8 BOM + OWASP sanitized)
	billRec := newMemResponseWriter()
	billReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "/api/v1/billing/export?format=csv", nil)
	s.handleExportBillingLedger(billRec, billReq)
	if billRec.code == http.StatusOK && billRec.buf.Len() > 0 {
		entries = append(entries, evidenceEntry{
			Name: "03-billing-ledger.csv",
			Data: billRec.buf.Bytes(),
		})
	}

	// 4. External Share Links Governance Ledger CSV
	var shareBuf bytes.Buffer
	shareBuf.Write([]byte{0xEF, 0xBB, 0xBF})
	sw := csv.NewWriter(&shareBuf)
	_ = sw.Write([]string{"分享ID", "标题", "创建人", "所属部门", "浏览次数", "状态", "有效期", "创建时间"})
	if rows, err := s.store.Pool.Query(r.Context(), `
		SELECT sh.id, sh.title, COALESCE(u.display_name, sh.created_by), COALESCE(d.name, '总公司（全员）'),
		       sh.view_count, sh.revoked, sh.expires_at, sh.created_at
		FROM session_shares sh
		LEFT JOIN users u ON u.id = sh.created_by
		LEFT JOIN departments d ON d.id = u.department_id
		ORDER BY sh.created_at DESC LIMIT 500
	`); err == nil {
		for rows.Next() {
			var id, title, creator, dept string
			var views int64
			var revoked bool
			var exp *time.Time
			var created time.Time
			if rows.Scan(&id, &title, &creator, &dept, &views, &revoked, &exp, &created) == nil {
				status := "生效中"
				expStr := "长期有效"
				if exp != nil {
					expStr = exp.Format("2006-01-02 15:04:05")
					if exp.Before(now) {
						status = "已过期"
					}
				}
				if revoked {
					status = "已作废"
				}
				_ = sw.Write(sanitizeCSVRow([]string{
					id, title, creator, dept, fmt.Sprintf("%d", views), status, expStr, created.Format("2006-01-02 15:04:05"),
				}))
			}
		}
		rows.Close()
	}
	sw.Flush()
	entries = append(entries, evidenceEntry{
		Name: "04-external-share-links.csv",
		Data: shareBuf.Bytes(),
	})

	// 5. Zero-Secret Enterprise Config Backup JSON
	bkRec := newMemResponseWriter()
	bkReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, "/api/v1/enterprise/backup/export", nil)
	s.handleExportEnterpriseBackup(bkRec, bkReq)
	if bkRec.code == http.StatusOK && bkRec.buf.Len() > 0 {
		entries = append(entries, evidenceEntry{
			Name: "05-enterprise-config-backup-zero-secret.json",
			Data: bkRec.buf.Bytes(),
		})
	}

	zipBytes, err := buildComplianceEvidenceZip(entries, now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "生成合规举证打包失败: " + err.Error()})
		return
	}

	s.audit(r.Context(), r, "export_compliance_pack", "security", "compliance_pack", map[string]any{
		"file_count": len(entries) + 1,
		"bytes":      len(zipBytes),
	})

	filename := fmt.Sprintf("corpdock-compliance-pack-%s.zip", now.Format("20060102"))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(zipBytes)
}

// handleBatchZipArtifacts bundles up to 50 authorized sandbox/storage artifacts into a single ZIP download.
// Enforces per-artifact session ownership RBAC (canAccessSession) and a strict 64 MiB total uncompressed cap.
func (s *Server) handleBatchZipArtifacts(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body struct {
		ArtifactIDs []string `json:"artifact_ids"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求参数格式错误"})
		return
	}
	cleanIDs := make([]string, 0, len(body.ArtifactIDs))
	seenID := map[string]bool{}
	for _, raw := range body.ArtifactIDs {
		id := strings.TrimSpace(raw)
		if id != "" && !seenID[id] {
			seenID[id] = true
			cleanIDs = append(cleanIDs, id)
		}
	}
	if len(cleanIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请至少选择 1 个文件打包下载"})
		return
	}
	if len(cleanIDs) > 50 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "单次最多批量打包 50 个文件"})
		return
	}
	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}

	const maxTotalBytes int64 = 64 << 20 // 64 MiB
	var totalBytes int64
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	usedNames := map[string]int{}
	added := 0

	for _, artID := range cleanIDs {
		var sid, fn, rp, objKey string
		err := s.store.Pool.QueryRow(ctx,
			`SELECT session_id, filename, rel_path, COALESCE(object_key,'') FROM artifacts WHERE id=$1`, artID).
			Scan(&sid, &fn, &rp, &objKey)
		if err != nil {
			continue
		}
		if !s.canAccessSession(ctx, sid) {
			_ = zw.Close()
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "包含无权访问的其他员工私密文件，已拦截打包"})
			return
		}
		var rc io.ReadCloser
		if s.registry != nil && s.registry.Sandbox != nil {
			rc, err = s.registry.Sandbox.DownloadFile(ctx, sid, rp)
		} else {
			err = fmt.Errorf("sandbox unavailable")
		}
		if err != nil && objKey != "" && s.registry != nil && s.registry.Storage != nil {
			rc, _, err = s.registry.Storage.Get(ctx, objKey)
		}
		if err != nil || rc == nil {
			continue
		}
		remaining := maxTotalBytes - totalBytes
		if remaining <= 0 {
			_ = rc.Close()
			break
		}
		data, rErr := io.ReadAll(io.LimitReader(rc, remaining+1))
		_ = rc.Close()
		if rErr != nil || int64(len(data)) > remaining {
			_ = zw.Close()
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "所选文件总大小超过 64 MB 打包上限，请分批下载"})
			return
		}
		totalBytes += int64(len(data))

		safe := sanitizeDownloadFilename(fn)
		if safe == "" {
			safe = artID
		}
		count := usedNames[safe]
		usedNames[safe] = count + 1
		if count > 0 {
			ext := filepath.Ext(safe)
			base := strings.TrimSuffix(safe, ext)
			safe = fmt.Sprintf("%s(%d)%s", base, count+1, ext)
		}
		fw, err := zw.Create(safe)
		if err != nil {
			continue
		}
		_, _ = fw.Write(data)
		added++
	}
	_ = zw.Close()

	if added == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "所选文件不存在或已被清理"})
		return
	}

	s.audit(ctx, r, "batch_download_artifacts", "artifact", "batch_zip", map[string]any{
		"file_count": added,
		"bytes":      out.Len(),
	})
	filename := fmt.Sprintf("corpdock-files-%s.zip", time.Now().Format("20060102"))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out.Bytes())
}
