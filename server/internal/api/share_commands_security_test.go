package api

import (
	"net/http"
	"strings"
	"testing"
)

func TestShareSnapshotDLPRedaction(t *testing.T) {
	fakeAliyun := "LTAI" + "5tAbCdEfGhIjKlMnOpQr"
	fakeTencent := "AKID" + "z8krbsJ5yKBZQpn74WFkmLPx3EXAMPLE"
	fakeCorpKey := "cd_sk_" + "1234567890abcdef12345678"
	events := []rawSessionEvent{
		{
			Seq:       1,
			EventType: "user",
			Content:   "帮我排查账号 13812345678 使用阿里云密钥 " + fakeAliyun + " 报错原因",
		},
		{
			Seq:       2,
			EventType: "tool_call",
			Content:   "kb_search",
		},
		{
			Seq:       3,
			EventType: "message",
			Content:   "已核对配置，切勿泄露密钥 " + fakeCorpKey + " 或腾讯云 " + fakeTencent + "。",
		},
	}

	snap := SanitizeShareSnapshot(events, true)
	if len(snap) != 2 {
		t.Fatalf("expected 2 sanitized messages, got %d", len(snap))
	}
	for _, item := range snap {
		for _, leaked := range []string{"13812345678", fakeAliyun, fakeCorpKey, fakeTencent} {
			if strings.Contains(item.Content, leaked) {
				t.Fatalf("public share snapshot leaked sensitive token %q in: %s", leaked, item.Content)
			}
		}
	}
	if len(snap[1].Tools) != 1 || snap[1].Tools[0] != "kb_search" {
		t.Fatalf("expected tool summary preserved when includeTools=true, got %+v", snap[1].Tools)
	}
}

func TestSlashCommandsRouteRBAC(t *testing.T) {
	superAdmin := RequestPrincipal{UserID: "user-admin", DepartmentID: "dept-root", Role: "super_admin"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}

	for _, tc := range []struct {
		method string
		path   string
	}{
		{http.MethodPost, "/api/v1/commands"},
		{http.MethodPut, "/api/v1/commands/cmd-1"},
		{http.MethodDelete, "/api/v1/commands/cmd-1"},
	} {
		if allowed, req, _ := EvaluateRouteRBAC(tc.method, tc.path, member); allowed || req != "dept_admin" {
			t.Fatalf("expected member blocked on %s %s, got allowed=%v req=%s", tc.method, tc.path, allowed, req)
		}
		if allowed, _, _ := EvaluateRouteRBAC(tc.method, tc.path, deptAdmin); !allowed {
			t.Fatalf("expected dept_admin allowed on %s %s", tc.method, tc.path)
		}
		if allowed, _, _ := EvaluateRouteRBAC(tc.method, tc.path, superAdmin); !allowed {
			t.Fatalf("expected super_admin allowed on %s %s", tc.method, tc.path)
		}
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/commands", member); !allowed {
		t.Fatalf("expected member allowed to list slash commands")
	}
}
