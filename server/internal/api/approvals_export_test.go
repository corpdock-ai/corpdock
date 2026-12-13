package api

import (
	"bytes"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestCountOverdueApprovalsAndCSVExport(t *testing.T) {
	now := time.Date(2026, 12, 13, 22, 0, 0, 0, time.UTC)
	resolved := now.Add(-10 * time.Minute)
	rows := []approvalExportRow{
		{
			ID:             "appr-1",
			Status:         "pending",
			ToolName:       "erp_update_price",
			ConnectorName:  "ERP",
			RequesterName:  "=CMD('calc')",
			DepartmentName: "销售一部",
			ToolArgs:       `{"sku":"A1"}`,
			CreatedAt:      now.Add(-45 * time.Minute),
		},
		{
			ID:             "appr-2",
			Status:         "pending",
			ToolName:       "quota_topup_request",
			ConnectorName:  "billing-quota",
			RequesterName:  "李四",
			DepartmentName: "财务部",
			CreatedAt:      now.Add(-10 * time.Minute),
		},
		{
			ID:         "appr-3",
			Status:     "approved",
			ToolName:   "wiki_publish",
			CreatedAt:  now.Add(-90 * time.Minute),
			ResolvedAt: &resolved,
		},
	}

	if got := countOverdueApprovals(rows, 30, now); got != 1 {
		t.Fatalf("expected 1 overdue pending approval, got %d", got)
	}

	csvBytes := buildApprovalsExportCSV(rows)
	if !bytes.HasPrefix(csvBytes, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("expected UTF-8 BOM prefix on approvals CSV")
	}
	csvStr := string(csvBytes)
	if !strings.Contains(csvStr, "'=CMD('calc')") {
		t.Fatalf("expected OWASP formula injection neutralization, got:\n%s", csvStr)
	}
	if !strings.Contains(csvStr, "待审批") || !strings.Contains(csvStr, "已批准") {
		t.Fatalf("expected localized Chinese status labels, got:\n%s", csvStr)
	}
}

func TestApprovalsExportRBACDeptAdminOrHigher(t *testing.T) {
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/approvals/export", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied GET /api/v1/approvals/export")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/approvals/export", RequestPrincipal{Role: "dept_admin"}); !ok {
		t.Fatalf("dept_admin must be allowed GET /api/v1/approvals/export")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/approvals/export", RequestPrincipal{Role: "super_admin"}); !ok {
		t.Fatalf("super_admin must be allowed GET /api/v1/approvals/export")
	}
}
