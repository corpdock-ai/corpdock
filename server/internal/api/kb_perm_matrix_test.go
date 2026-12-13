package api

import (
	"bytes"
	"net/http"
	"strings"
	"testing"
)

func TestKBPermissionMatrixHelpersAndRBAC(t *testing.T) {
	if !deptCanReadKB([]string{"dept-root"}, "dept-sales") {
		t.Fatalf("dept-root KB must be readable by all departments")
	}
	if deptCanReadKB([]string{"dept-finance"}, "dept-sales") {
		t.Fatalf("dept-finance KB must NOT be readable by dept-sales")
	}
	if !deptCanReadKB([]string{"dept-finance"}, "dept-finance") {
		t.Fatalf("dept-finance KB must be readable by dept-finance")
	}
	if isCompanyWideKB([]string{"dept-finance"}) {
		t.Fatalf("dept-finance KB is not company-wide")
	}
	if !isCompanyWideKB([]string{"dept-root"}) {
		t.Fatalf("dept-root KB must be company-wide")
	}

	depts := []kbPermMatrixDept{{ID: "dept-sales", Name: "销售部"}, {ID: "dept-fin", Name: "财务部"}}
	rows := []kbPermMatrixRow{
		{
			ID: "kb-1", Name: "=EVIL()财务机密库", KBType: "document", DocCount: 3, ChunkCount: 12,
			IsCompanyWide: false, DeptAccess: map[string]bool{"dept-sales": false, "dept-fin": true},
		},
	}
	csvBytes := buildKBPermissionMatrixCSV(depts, rows)
	if !bytes.HasPrefix(csvBytes, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("expected UTF-8 BOM on permission matrix CSV")
	}
	csvStr := string(csvBytes)
	if !strings.Contains(csvStr, "'=EVIL()财务机密库") || !strings.Contains(csvStr, "隔离,可访问") {
		t.Fatalf("unexpected CSV output:\n%s", csvStr)
	}

	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/knowledge-bases/permission-matrix", RequestPrincipal{Role: "member"}); ok {
		t.Fatalf("member must be denied GET /api/v1/knowledge-bases/permission-matrix")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/knowledge-bases/permission-matrix", RequestPrincipal{Role: "dept_admin"}); !ok {
		t.Fatalf("dept_admin must be allowed GET /api/v1/knowledge-bases/permission-matrix")
	}
}
