package api

import (
	"net/http"
	"reflect"
	"testing"
)

func TestNormalizeAndMergeDocTags(t *testing.T) {
	got := normalizeTags([]string{" #差旅 ", "财务", "#财务", "", "   ", "2026"})
	want := []string{"差旅", "财务", "2026"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("normalizeTags mismatch: got %v want %v", got, want)
	}

	appended := mergeDocTags([]string{"旧标签", "财务"}, []string{"#财务", "新标签"}, "append")
	wantAppend := []string{"旧标签", "财务", "新标签"}
	if !reflect.DeepEqual(appended, wantAppend) {
		t.Fatalf("mergeDocTags append mismatch: got %v want %v", appended, wantAppend)
	}

	replaced := mergeDocTags([]string{"旧标签", "财务"}, []string{"#合规", "2026"}, "replace")
	wantReplace := []string{"合规", "2026"}
	if !reflect.DeepEqual(replaced, wantReplace) {
		t.Fatalf("mergeDocTags replace mismatch: got %v want %v", replaced, wantReplace)
	}
}

func TestRBACBatchDeleteKBDocs(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-lead1", Role: "dept_admin"}
	superAdmin := RequestPrincipal{UserID: "user-admin", Role: "super_admin"}

	if ok, reqRole, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/knowledge-bases/kb-1/documents/batch-delete", member); ok || reqRole != "dept_admin" {
		t.Fatalf("member must be denied batch-delete with required_role=dept_admin, got ok=%v req=%s", ok, reqRole)
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/knowledge-bases/kb-1/documents/batch-delete", deptAdmin); !ok {
		t.Fatalf("dept_admin should be allowed batch-delete")
	}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/knowledge-bases/kb-1/documents/batch-delete", superAdmin); !ok {
		t.Fatalf("super_admin should be allowed batch-delete")
	}
}
