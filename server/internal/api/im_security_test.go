package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestVerifyIMWebhookSignatureEnforcesHeadersWhenSecretSet(t *testing.T) {
	secret := "corp_im_test_secret_99"
	nowSec := strconv.FormatInt(time.Now().Unix(), 10)
	nowMs := strconv.FormatInt(time.Now().UnixMilli(), 10)
	rawMsg := []byte(`{"header":{"event_type":"im.message.receive_v1"},"event":{"message":{"content":"{\"text\":\"hi\"}"}}}`)
	rawChallenge := []byte(`{"type":"url_verification","challenge":"ping_123"}`)

	// 1. Feishu: missing header on real message MUST be rejected (closes header-omission bypass)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/channels/feishu/webhook", bytes.NewReader(rawMsg))
	if ok, reason := verifyIMWebhookSignature("feishu", secret, req, rawMsg); ok {
		t.Fatalf("expected feishu missing signature header to be rejected")
	} else if !strings.Contains(reason, "missing") {
		t.Fatalf("unexpected reason: %s", reason)
	}

	// 2. Feishu: stateless url_verification challenge allowed without signature header
	reqChall := httptest.NewRequest(http.MethodPost, "/api/v1/channels/feishu/webhook", bytes.NewReader(rawChallenge))
	if ok, reason := verifyIMWebhookSignature("feishu", secret, reqChall, rawChallenge); !ok {
		t.Fatalf("expected feishu url_verification challenge to pass, got %s", reason)
	}

	// 3. Feishu: valid SHA-256 signature passes
	nonce := "nonce123"
	h := sha256.New()
	_, _ = h.Write([]byte(nowSec + nonce + secret))
	_, _ = h.Write(rawMsg)
	goodFeishuSig := hex.EncodeToString(h.Sum(nil))
	reqValidF := httptest.NewRequest(http.MethodPost, "/api/v1/channels/feishu/webhook", bytes.NewReader(rawMsg))
	reqValidF.Header.Set("X-Lark-Request-Timestamp", nowSec)
	reqValidF.Header.Set("X-Lark-Request-Nonce", nonce)
	reqValidF.Header.Set("X-Lark-Signature", goodFeishuSig)
	if ok, reason := verifyIMWebhookSignature("feishu", secret, reqValidF, rawMsg); !ok {
		t.Fatalf("expected valid feishu signature to pass, got %s", reason)
	}

	// 4. DingTalk: missing sign header rejected; valid HMAC-SHA256 passes
	reqDTNoSig := httptest.NewRequest(http.MethodPost, "/api/v1/channels/dingtalk/webhook", bytes.NewReader(rawMsg))
	if ok, _ := verifyIMWebhookSignature("dingtalk", secret, reqDTNoSig, rawMsg); ok {
		t.Fatalf("expected dingtalk missing sign header to be rejected")
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(nowMs + "\n" + secret))
	goodDTSig := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	reqValidDT := httptest.NewRequest(http.MethodPost, "/api/v1/channels/dingtalk/webhook", bytes.NewReader(rawMsg))
	reqValidDT.Header.Set("timestamp", nowMs)
	reqValidDT.Header.Set("sign", goodDTSig)
	if ok, reason := verifyIMWebhookSignature("dingtalk", secret, reqValidDT, rawMsg); !ok {
		t.Fatalf("expected valid dingtalk signature to pass, got %s", reason)
	}

	// 5. WeCom: missing msg_signature rejected; valid body-bound SHA-1 passes
	reqWCNoSig := httptest.NewRequest(http.MethodPost, "/api/v1/channels/wecom/webhook", bytes.NewReader(rawMsg))
	if ok, _ := verifyIMWebhookSignature("wecom", secret, reqWCNoSig, rawMsg); ok {
		t.Fatalf("expected wecom missing msg_signature to be rejected")
	}
	parts := []string{secret, nowSec, nonce, string(rawMsg)}
	sort.Strings(parts)
	wcSum := sha1.Sum([]byte(strings.Join(parts, "")))
	goodWCSig := hex.EncodeToString(wcSum[:])
	reqValidWC := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/channels/wecom/webhook?timestamp=%s&nonce=%s&msg_signature=%s", nowSec, nonce, goodWCSig), bytes.NewReader(rawMsg))
	if ok, reason := verifyIMWebhookSignature("wecom", secret, reqValidWC, rawMsg); !ok {
		t.Fatalf("expected valid wecom signature to pass, got %s", reason)
	}
}

func TestCanApproveIMCardUserRBAC(t *testing.T) {
	cases := []struct {
		name  string
		user  resolvedIMUser
		allow bool
	}{
		{"unbound guest", resolvedIMUser{Found: false, ExternalUserID: "guest_1"}, false},
		{"offboarded admin", resolvedIMUser{Found: true, Role: "super_admin", Status: "disabled"}, false},
		{"active member", resolvedIMUser{Found: true, Role: "member", Status: "active"}, false},
		{"active dept_admin", resolvedIMUser{Found: true, Role: "dept_admin", Status: "active"}, true},
		{"active super_admin", resolvedIMUser{Found: true, Role: "super_admin", Status: "active"}, true},
	}
	for _, tc := range cases {
		if ok, _ := canApproveIMCardUser(tc.user); ok != tc.allow {
			t.Errorf("%s: got allow=%v, want %v", tc.name, ok, tc.allow)
		}
	}
}

func TestIMCardCallbackBindsAuthenticatedReviewerAndEnforcesRBAC(t *testing.T) {
	s := &Server{
		imManager: drivers.NewIMManager(),
		registry:  &core.Registry{},
	}

	// Member must get 403 even if hitting handler directly
	memberCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-fin1", DisplayName: "陈芳", Role: "member", Status: "active",
	})
	reqMem := httptest.NewRequest(http.MethodPost, "/api/v1/channels/feishu/card-callback",
		strings.NewReader(`{"approval_id":"appr-1","approved":true,"reviewer":"Spoofed CEO"}`)).WithContext(memberCtx)
	reqMem.SetPathValue("platform", "feishu")
	rrMem := httptest.NewRecorder()
	s.handleChannelCardCallback(rrMem, reqMem)
	if rrMem.Code != http.StatusForbidden {
		t.Fatalf("expected member card-callback 403, got %d", rrMem.Code)
	}

	// Dept-admin succeeds, and spoofed body.reviewer MUST be ignored in favor of JWT principal DisplayName
	adminCtx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-sales1", DisplayName: "张伟 (销售主管)", Role: "dept_admin", Status: "active",
	})
	reqAdm := httptest.NewRequest(http.MethodPost, "/api/v1/channels/feishu/card-callback",
		strings.NewReader(`{"approval_id":"appr-2","approved":true,"reviewer":"Spoofed CEO"}`)).WithContext(adminCtx)
	reqAdm.SetPathValue("platform", "feishu")
	rrAdm := httptest.NewRecorder()
	s.handleChannelCardCallback(rrAdm, reqAdm)
	if rrAdm.Code != http.StatusOK {
		t.Fatalf("expected dept_admin card-callback 200, got %d: %s", rrAdm.Code, rrAdm.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rrAdm.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if got, _ := out["reviewer"].(string); got != "张伟 (销售主管)" {
		t.Fatalf("reviewer spoofing detected: got %q, want %q", got, "张伟 (销售主管)")
	}
}

func TestIMBridgeStatusRBACAndDedupHardCap(t *testing.T) {
	member := RequestPrincipal{UserID: "user-fin1", Role: "member", Status: "active"}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/channels/bridge-status", member); ok {
		t.Fatalf("member must be blocked from GET /api/v1/channels/bridge-status")
	}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", Role: "dept_admin", Status: "active"}
	if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/channels/bridge-status", deptAdmin); !ok {
		t.Fatalf("dept_admin should be allowed on GET /api/v1/channels/bridge-status")
	}

	// Verify dedupCache remains strictly bounded <= 4096 under 5,000-event flood
	mgr := drivers.NewIMManager()
	for i := 0; i < 5000; i++ {
		if dup := mgr.CheckAndMarkEvent("feishu", fmt.Sprintf("evt_%d", i)); dup {
			t.Fatalf("unique event %d falsely flagged as duplicate", i)
		}
	}
	if sz := mgr.DedupCacheSize(); sz > 4096 {
		t.Fatalf("dedupCache exceeded hard cap: size=%d > 4096", sz)
	}
}
