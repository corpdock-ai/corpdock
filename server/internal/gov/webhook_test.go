package gov

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWebhookSignatureAndDelivery(t *testing.T) {
	var gotSig, gotUA, gotCT string
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSig = r.Header.Get("X-Webhook-Signature")
		gotUA = r.Header.Get("User-Agent")
		gotCT = r.Header.Get("Content-Type")
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	secret := "corpdock-hook-secret-2026"
	payload := WebhookPayload{
		Event: "task_success", TaskID: "auto-1", TaskName: "每日巡检", RunID: "run-123",
		Status: "success", Result: "OK", DurationMs: 1200, Timestamp: 1761120000000,
	}

	status, details := DeliverAutomationWebhooks(context.Background(), []WebhookTarget{
		{Type: "webhook", URL: srv.URL, Secret: secret, Events: []string{"success", "failed"}},
		{Type: "webhook", URL: "https://example.com/only-failed", Events: []string{"failed"}},
	}, payload, true)

	if status != "success" || len(details) != 2 || details[1].Status != "skipped" {
		t.Fatalf("unexpected delivery result: status=%s details=%+v", status, details)
	}
	if gotUA != "automation-scheduler/1.0" || gotCT != "application/json" {
		t.Fatalf("unexpected headers: ua=%q ct=%q", gotUA, gotCT)
	}
	if !VerifyWebhookSignature(secret, gotBody, gotSig) {
		t.Fatalf("HMAC-SHA256 signature verification failed! gotSig=%q", gotSig)
	}

	// Verify SSRF block when allowPrivate=false
	st2, det2 := DeliverAutomationWebhooks(context.Background(), []WebhookTarget{
		{Type: "webhook", URL: "http://169.254.169.254/latest/meta-data"},
	}, payload, false)
	if st2 != "failed" || len(det2) != 1 || det2[0].Error == "" {
		t.Fatalf("expected SSRF block on metadata webhook, got status=%s details=%+v", st2, det2)
	}
}
