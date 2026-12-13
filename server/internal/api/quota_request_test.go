package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestQuotaRequestValidationGuards(t *testing.T) {
	srv := &Server{}
	withMember := func(req *http.Request) *http.Request {
		return req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
			UserID:         "user-fin1",
			DisplayName:    "财务小王",
			DepartmentName: "财务部",
			Role:           "member",
		}))
	}

	cases := []struct {
		name string
		body string
		want int
	}{
		{"zero amount rejected", `{"add_usd":0,"reason":"测试提额"}`, http.StatusBadRequest},
		{"negative amount rejected", `{"add_usd":-10,"reason":"测试提额"}`, http.StatusBadRequest},
		{"excessive amount rejected", `{"add_usd":999,"reason":"测试提额"}`, http.StatusBadRequest},
		{"empty reason rejected", `{"add_usd":20,"reason":" "}`, http.StatusBadRequest},
		{"valid request reaches store guard (503 when nil store)", `{"add_usd":20,"reason":"本周标书分析冲刺"}`, http.StatusServiceUnavailable},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := withMember(httptest.NewRequest(http.MethodPost, "/api/v1/me/quota-request", bytes.NewBufferString(tc.body)))
			rec := httptest.NewRecorder()
			srv.handleCreateQuotaRequest(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status=%d, want %d; body=%s", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestComputeBudgetSummaryAndUsageHandler(t *testing.T) {
	rem, pct := computeBudgetSummary(50, 12.5)
	if rem != 37.5 || pct != 25.0 {
		t.Fatalf("expected (37.5, 25.0), got (%v, %v)", rem, pct)
	}
	rem2, pct2 := computeBudgetSummary(20, 30)
	if rem2 != 0 || pct2 != 100.0 {
		t.Fatalf("overspent budget should clamp to (0, 100), got (%v, %v)", rem2, pct2)
	}

	srv := &Server{}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me/usage-summary", nil)
	reqAuth := req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
		UserID:         "user-fin1",
		DisplayName:    "李四",
		DepartmentName: "财务部",
		Role:           "member",
	}))
	rec2 := httptest.NewRecorder()
	srv.handleMyUsageSummary(rec2, reqAuth)
	if rec2.Code != http.StatusOK {
		t.Fatalf("authenticated member should get 200, got %d", rec2.Code)
	}
	if !bytes.Contains(rec2.Body.Bytes(), []byte(`"user_id":"user-fin1"`)) || !bytes.Contains(rec2.Body.Bytes(), []byte(`"usage_pct":0`)) {
		t.Fatalf("unexpected usage summary JSON: %s", rec2.Body.String())
	}
}
