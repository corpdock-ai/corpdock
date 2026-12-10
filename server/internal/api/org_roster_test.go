package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParseRosterCSV_BilingualAndBOM(t *testing.T) {
	csvText := "\uFEFF用户名,姓名,邮箱,部门,角色,月度预算,飞书ID,钉钉ID,企微ID\n" +
		"wangwu,王五,wangwu@corp.cn,研发中心,部门主管,80,ou_feishu_w5,dt_w5,\n" +
		"zhaoliu,赵六,zhaoliu@corp.cn,市场部,员工,25,,,wc_z6\n" +
		",缺用户名,,市场部,员工,10,,,\n"

	rows, errs := parseRosterCSV(csvText)
	if len(rows) != 2 {
		t.Fatalf("expected 2 valid rows, got %d (errs=%v)", len(rows), errs)
	}
	if len(errs) != 1 {
		t.Fatalf("expected 1 skipped-row warning, got %v", errs)
	}
	if rows[0].Username != "wangwu" || rows[0].Role != "dept_admin" || rows[0].MonthlyBudgetUSD != 80 || rows[0].FeishuID != "ou_feishu_w5" {
		t.Fatalf("unexpected row 0: %+v", rows[0])
	}
	if rows[1].Username != "zhaoliu" || rows[1].Role != "member" || rows[1].WeComID != "wc_z6" {
		t.Fatalf("unexpected row 1: %+v", rows[1])
	}

	// Missing required column
	badRows, badErrs := parseRosterCSV("email,department\na@b.com,HR\n")
	if len(badRows) != 0 || len(badErrs) == 0 {
		t.Fatalf("expected error on missing username/display_name columns")
	}
}

func TestDeleteDepartmentAndUser_Protections(t *testing.T) {
	srv := &Server{}
	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-admin", Role: "super_admin"})

	// Cannot delete dept-root
	reqDept := httptest.NewRequest(http.MethodDelete, "/api/v1/departments/dept-root", nil).WithContext(adminCtx)
	reqDept.SetPathValue("id", "dept-root")
	recDept := httptest.NewRecorder()
	srv.handleDeleteDepartment(recDept, reqDept)
	if recDept.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 protecting dept-root, got %d", recDept.Code)
	}

	// Cannot delete user-admin
	reqAdmin := httptest.NewRequest(http.MethodDelete, "/api/v1/users/user-admin", nil).WithContext(adminCtx)
	reqAdmin.SetPathValue("id", "user-admin")
	recAdmin := httptest.NewRecorder()
	srv.handleDeleteUser(recAdmin, reqAdmin)
	if recAdmin.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 protecting user-admin, got %d", recAdmin.Code)
	}

	// Cannot delete self
	selfCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-ops2", Role: "super_admin"})
	reqSelf := httptest.NewRequest(http.MethodDelete, "/api/v1/users/user-ops2", nil).WithContext(selfCtx)
	reqSelf.SetPathValue("id", "user-ops2")
	recSelf := httptest.NewRecorder()
	srv.handleDeleteUser(recSelf, reqSelf)
	if recSelf.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 protecting self delete, got %d", recSelf.Code)
	}
}
