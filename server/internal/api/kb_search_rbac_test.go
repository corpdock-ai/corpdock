package api

import (
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestEnforceSearchRBAC_PreventsDepartmentSpoofing(t *testing.T) {
	salesMember := RequestPrincipal{
		UserID:       "user-sales1",
		Role:         "dept_admin",
		DepartmentID: "dept-sales",
		DeptChain:    []string{"dept-sales", "dept-root"},
	}

	// 1. Attempting to spoof dept-fin MUST be clamped back to [dept-sales, dept-root] with spoofed=true
	reqSpoof := drivers.AdvancedSearchRequest{
		Query:       "财务内部审批红线",
		UserDeptIDs: []string{"dept-fin", "dept-root"},
	}
	out, spoofed := enforceSearchRBAC(salesMember, reqSpoof)
	if !spoofed {
		t.Fatalf("expected spoofed=true when dept_admin requests dept-fin")
	}
	if len(out.UserDeptIDs) != 2 || out.UserDeptIDs[0] != "dept-sales" || out.UserDeptIDs[1] != "dept-root" {
		t.Fatalf("expected clamped DeptChain [dept-sales dept-root], got %v", out.UserDeptIDs)
	}

	// 2. Empty UserDeptIDs bypass attempt MUST also be clamped
	outEmpty, spoofedEmpty := enforceSearchRBAC(salesMember, drivers.AdvancedSearchRequest{Query: "机密"})
	if !spoofedEmpty || len(outEmpty.UserDeptIDs) != 2 {
		t.Fatalf("expected empty dept bypass to be clamped, got spoofed=%v depts=%v", spoofedEmpty, outEmpty.UserDeptIDs)
	}

	// 3. Legitimate own-dept search passes with spoofed=false
	outLegit, spoofedLegit := enforceSearchRBAC(salesMember, drivers.AdvancedSearchRequest{
		Query:       "销售报价",
		UserDeptIDs: []string{"dept-sales"},
	})
	if spoofedLegit || len(outLegit.UserDeptIDs) != 2 {
		t.Fatalf("expected legitimate own-dept search with spoofed=false, got spoofed=%v depts=%v", spoofedLegit, outLegit.UserDeptIDs)
	}

	// 4. Super admin retains RBAC simulation capability
	superAdmin := RequestPrincipal{
		UserID:    "user-admin",
		Role:      "super_admin",
		DeptChain: []string{"dept-root"},
	}
	outAdmin, spoofedAdmin := enforceSearchRBAC(superAdmin, drivers.AdvancedSearchRequest{
		Query:       "财务制度",
		UserDeptIDs: []string{"dept-fin"},
	})
	if spoofedAdmin || len(outAdmin.UserDeptIDs) != 1 || outAdmin.UserDeptIDs[0] != "dept-fin" {
		t.Fatalf("expected super_admin simulation preserved, got spoofed=%v depts=%v", spoofedAdmin, outAdmin.UserDeptIDs)
	}
}
