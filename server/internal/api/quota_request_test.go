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
