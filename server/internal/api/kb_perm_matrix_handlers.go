package api

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"net/http"
	"strings"
	"time"
)

type kbPermMatrixDept struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type kbPermMatrixRow struct {
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	KBType         string          `json:"kb_type"`
	DocCount       int             `json:"doc_count"`
	ChunkCount     int             `json:"chunk_count"`
	IsCompanyWide  bool            `json:"is_company_wide"`
	AllowedDeptIDs []string        `json:"allowed_dept_ids"`
	DeptAccess     map[string]bool `json:"dept_access"`
}

func deptCanReadKB(allowedDepts []string, deptID string) bool {
	if len(allowedDepts) == 0 {
		return true
	}
	for _, d := range allowedDepts {
		if d == "dept-root" || d == "*" || d == deptID {
			return true
		}
	}
	return false
}

func isCompanyWideKB(allowedDepts []string) bool {
	if len(allowedDepts) == 0 {
		return true
	}
	for _, d := range allowedDepts {
		if d == "dept-root" || d == "*" {
			return true
		}
	}
	return false
}

func buildKBPermissionMatrixCSV(depts []kbPermMatrixDept, rows []kbPermMatrixRow) []byte {
	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(&buf)
	header := []string{"知识库名称", "类型", "权限范围", "文档数", "切片数"}
	for _, d := range depts {
		header = append(header, d.Name)
	}
	_ = cw.Write(sanitizeCSVRow(header))

	for _, r := range rows {
		scope := "部门隔离"
		if r.IsCompanyWide {
			scope = "全员共享"
		}
		line := []string{
			r.Name,
			r.KBType,
			scope,
			fmt.Sprintf("%d", r.DocCount),
			fmt.Sprintf("%d", r.ChunkCount),
		}
		for _, d := range depts {
			if r.DeptAccess[d.ID] {
				line = append(line, "可访问")
			} else {
				line = append(line, "隔离")
			}
		}
		_ = cw.Write(sanitizeCSVRow(line))
	}
	cw.Flush()
	return buf.Bytes()
}

// handleKBPermissionMatrix returns a cross-tabulated KB x Department access matrix
// (JSON or UTF-8 BOM CSV) for enterprise RBAC auditing.
func (s *Server) handleKBPermissionMatrix(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p := PrincipalFromContext(ctx)
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可查看知识库权限审计矩阵"})
		return
	}

	depts := make([]kbPermMatrixDept, 0)
	if s.store != nil && s.store.Pool != nil {
		if rows, err := s.store.Pool.Query(ctx, `SELECT id, name FROM departments ORDER BY created_at ASC`); err == nil {
			for rows.Next() {
				var d kbPermMatrixDept
				if rows.Scan(&d.ID, &d.Name) == nil {
					if p.IsSuperAdmin() || d.ID == "dept-root" || d.ID == p.DepartmentID {
						depts = append(depts, d)
					}
				}
			}
			rows.Close()
		}
	}

	matrix := make([]kbPermMatrixRow, 0)
	companyWideCnt := 0
	isolatedCnt := 0

	if s.store != nil && s.store.Pool != nil {
		rows, err := s.store.Pool.Query(ctx, `
			SELECT kb.id, kb.name, COALESCE(kb.kb_type,'document'), COALESCE(kb.allowed_dept_ids,'{}'),
			       (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id),
			       (SELECT COALESCE(SUM(d.chunk_count),0) FROM kb_documents d WHERE d.kb_id = kb.id)
			FROM knowledge_bases kb
			ORDER BY kb.created_at ASC
		`)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		for rows.Next() {
			var row kbPermMatrixRow
			var allowed []string
			if rows.Scan(&row.ID, &row.Name, &row.KBType, &allowed, &row.DocCount, &row.ChunkCount) == nil {
				if !p.IsSuperAdmin() && !deptCanReadKB(allowed, p.DepartmentID) {
					continue
				}
				row.AllowedDeptIDs = allowed
				row.IsCompanyWide = isCompanyWideKB(allowed)
				if row.IsCompanyWide {
					companyWideCnt++
				} else {
					isolatedCnt++
				}
				row.DeptAccess = make(map[string]bool, len(depts))
				for _, d := range depts {
					row.DeptAccess[d.ID] = deptCanReadKB(allowed, d.ID)
				}
				matrix = append(matrix, row)
			}
		}
		rows.Close()
	}

	if strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("format")), "csv") {
		s.audit(ctx, r, "export_kb_permission_matrix", "knowledge_base", "matrix", map[string]any{
			"kbs": len(matrix), "depts": len(depts),
		})
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-kb-permissions-%s.csv\"", time.Now().Format("20060102")))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buildKBPermissionMatrixCSV(depts, matrix))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"departments":        depts,
		"knowledge_bases":    matrix,
		"company_wide_count": companyWideCnt,
		"isolated_count":     isolatedCnt,
		"generated_at":       time.Now().UTC().Format(time.RFC3339),
	})
}
