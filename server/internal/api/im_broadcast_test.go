package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBroadcastIMAnnouncementGuardsAndDryRun(t *testing.T) {
	srv := &Server{}
	withRole := func(req *http.Request, role string) *http.Request {
		return req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
			UserID:      "u-1",
			DisplayName: "Tester",
			Role:        role,
		}))
	}

	// 1. Non-super-admin blocked -> 403
	reqMember := withRole(httptest.NewRequest(http.MethodPost, "/api/v1/channels/broadcast", bytes.NewBufferString(`{"title":"公告","markdown_body":"正文","dry_run":true}`)), "dept_admin")
	recMember := httptest.NewRecorder()
	srv.handleBroadcastIMAnnouncement(recMember, reqMember)
	if recMember.Code != http.StatusForbidden {
		t.Fatalf("dept_admin expected 403, got %d", recMember.Code)
	}

	// 2. Empty title rejected -> 400
	reqBad := withRole(httptest.NewRequest(http.MethodPost, "/api/v1/channels/broadcast", bytes.NewBufferString(`{"title":"","markdown_body":"正文","dry_run":true}`)), "super_admin")
	recBad := httptest.NewRecorder()
	srv.handleBroadcastIMAnnouncement(recBad, reqBad)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("empty title expected 400, got %d", recBad.Code)
	}

	// 3. Unsupported platform rejected -> 400
	reqPlat := withRole(httptest.NewRequest(http.MethodPost, "/api/v1/channels/broadcast", bytes.NewBufferString(`{"title":"制度更新","markdown_body":"内容更新","platforms":["slack"],"dry_run":true}`)), "super_admin")
	recPlat := httptest.NewRecorder()
	srv.handleBroadcastIMAnnouncement(recPlat, reqPlat)
	if recPlat.Code != http.StatusBadRequest {
		t.Fatalf("unsupported platform expected 400, got %d", recPlat.Code)
	}

	// 4. Valid dry_run returns structured 3-platform preview -> 200
	reqOK := withRole(httptest.NewRequest(http.MethodPost, "/api/v1/channels/broadcast", bytes.NewBufferString(`{"title":"新差旅制度上线","markdown_body":"即日起请在企坞工作台查询 2026 新标准。","platforms":["feishu","dingtalk","wecom"],"dry_run":true}`)), "super_admin")
	recOK := httptest.NewRecorder()
	srv.handleBroadcastIMAnnouncement(recOK, reqOK)
	if recOK.Code != http.StatusOK {
		t.Fatalf("dry_run status=%d body=%s", recOK.Code, recOK.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(recOK.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out["dry_run"] != true || out["total_count"] != float64(3) {
		t.Fatalf("unexpected dry_run response: %v", out)
	}
}
