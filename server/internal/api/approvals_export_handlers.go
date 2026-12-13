package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

type approvalExportRow struct {
	ID             string     `json:"id"`
	Status         string     `json:"status"`
	ToolName       string     `json:"tool_name"`
	ConnectorName  string     `json:"connector_name"`
	RequesterID    string     `json:"requester_id"`
	RequesterName  string     `json:"requester_name"`
	DepartmentName string     `json:"department_name"`
	ReviewerID     string     `json:"reviewer_id"`
	ToolArgs       string     `json:"tool_args"`
	CreatedAt      time.Time  `json:"created_at"`
	ResolvedAt     *time.Time `json:"resolved_at,omitempty"`
}

func countOverdueApprovals(rows []approvalExportRow, slaWarnMinutes int, now time.Time) int {
	if slaWarnMinutes <= 0 {
		slaWarnMinutes = 30
	}
	threshold := time.Duration(slaWarnMinutes) * time.Minute
	cnt := 0
	for _, r := range rows {
		if r.Status == "pending" && now.Sub(r.CreatedAt) >= threshold {
			cnt++
		}
	}
	return cnt
}

func buildApprovalsExportCSV(rows []approvalExportRow) []byte {
	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF}) // UTF-8 BOM for Chinese Excel
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{
		"审批单号", "状态", "工具名称", "所属连接器", "申请人", "所属部门", "审批人", "发起时间", "处理时间", "请求参数",
	})
	for _, it := range rows {
		statusCN := it.Status
		switch it.Status {
		case "pending":
			statusCN = "待审批"
		case "approved":
			statusCN = "已批准"
		case "rejected":
			statusCN = "已拒绝"
		case "expired":
			statusCN = "已自动失效"
		}
		resolvedStr := ""
		if it.ResolvedAt != nil {
			resolvedStr = it.ResolvedAt.Format("2006-01-02 15:04:05")
		}
		_ = cw.Write(sanitizeCSVRow([]string{
			it.ID,
			statusCN,
			it.ToolName,
			it.ConnectorName,
			firstNonEmptyLocal(it.RequesterName, it.RequesterID),
			firstNonEmptyLocal(it.DepartmentName, "总公司"),
			it.ReviewerID,
			it.CreatedAt.Format("2006-01-02 15:04:05"),
			resolvedStr,
			it.ToolArgs,
		}))
	}
	cw.Flush()
	return buf.Bytes()
}

// handleExportApprovals exports up to 1,000 HITL approval records (CSV UTF-8 BOM or JSON)
// with SLA overdue telemetry and writes an enterprise audit log entry.
func (s *Server) handleExportApprovals(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if !p.IsDeptOrSuperAdmin() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "仅部门主管或企业超级管理员可导出合规审批台账"})
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "csv"
	}

	ctx := r.Context()
	slaWarn := 30
	var polRaw []byte
	if s.store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='approval_policy'`).Scan(&polRaw) == nil && len(polRaw) > 0 {
		var pm map[string]any
		if json.Unmarshal(polRaw, &pm) == nil {
			if v, ok := pm["sla_warning_minutes"].(float64); ok && v > 0 {
				slaWarn = int(v)
			}
		}
	}

	query := `
		SELECT a.id, a.status, a.tool_name,
		       COALESCE(c.name, a.connector_id, ''),
		       a.user_id, COALESCE(u.display_name, a.user_id),
		       COALESCE(d.name, '总公司'),
		       COALESCE(a.reviewer_id, ''), COALESCE(a.tool_args, '{}'),
		       a.created_at, a.resolved_at
		FROM approval_requests a
		LEFT JOIN connectors c ON c.id = a.connector_id
		LEFT JOIN users u ON u.id = a.user_id
		LEFT JOIN departments d ON d.id = u.department_id
	`
	args := []any{}
	if !p.IsSuperAdmin() && p.DepartmentID != "" && p.DepartmentID != "dept-root" {
		query += ` WHERE (u.department_id = $1 OR a.user_id = $2)`
		args = append(args, p.DepartmentID, p.UserID)
	}
	query += ` ORDER BY a.created_at DESC LIMIT 1000`

	rows, err := s.store.Pool.Query(ctx, query, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	list := make([]approvalExportRow, 0)
	for rows.Next() {
		var it approvalExportRow
		if rows.Scan(
			&it.ID, &it.Status, &it.ToolName, &it.ConnectorName,
			&it.RequesterID, &it.RequesterName, &it.DepartmentName,
			&it.ReviewerID, &it.ToolArgs, &it.CreatedAt, &it.ResolvedAt,
		) == nil {
			list = append(list, it)
		}
	}

	now := time.Now()
	overdue := countOverdueApprovals(list, slaWarn, now)
	s.audit(ctx, r, "export_approvals", "approval", format, map[string]any{
		"rows": len(list), "overdue_count": overdue,
	})

	if format == "json" {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-approvals-%s.json\"", now.Format("20060102")))
		writeJSON(w, http.StatusOK, map[string]any{
			"exported_at":         now.UTC().Format(time.RFC3339),
			"count":               len(list),
			"overdue_count":       overdue,
			"sla_warning_minutes": slaWarn,
			"items":               list,
		})
		return
	}

	csvBytes := buildApprovalsExportCSV(list)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"corpdock-approvals-%s.csv\"", now.Format("20060102")))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(csvBytes)
}
