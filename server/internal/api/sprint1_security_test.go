package api

import (
	"bytes"
	"crypto/sha1"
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

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func computeWeComSig(token, ts, nonce, msgEncrypt string) string {
	items := []string{token, ts, nonce}
	if msgEncrypt != "" {
		items = append(items, msgEncrypt)
	}
	sort.Strings(items)
	sum := sha1.Sum([]byte(strings.Join(items, "")))
	return hex.EncodeToString(sum[:])
}

func TestIssue21_PluginTestRBACAndURLMatch(t *testing.T) {
	member := RequestPrincipal{UserID: "u1", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "u2", Role: "dept_admin"}
	superAdmin := RequestPrincipal{UserID: "u0", Role: "super_admin"}

	for _, p := range []string{
		"/api/v1/graph/lightrag/test",
		"/api/v1/rag/rerank/test",
		"/api/v1/rag/ragflow/test",
	} {
		if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, p, member); ok {
			t.Fatalf("member must NOT access %s", p)
		}
		if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, p, deptAdmin); ok {
			t.Fatalf("dept_admin must NOT access %s", p)
		}
		if ok, _, _ := EvaluateRouteRBAC(http.MethodPost, p, superAdmin); !ok {
			t.Fatalf("super_admin must access %s", p)
		}
	}

	if !sameServiceBaseURL("", "https://api.siliconflow.cn/v1") {
		t.Fatalf("empty reqURL should reuse saved URL")
	}
	if !sameServiceBaseURL("https://api.siliconflow.cn/v1/", "https://API.SILICONFLOW.CN/v1") {
		t.Fatalf("equivalent base URLs should match")
	}
	if sameServiceBaseURL("https://evil.attacker.example/steal", "https://api.siliconflow.cn/v1") {
		t.Fatalf("different caller-supplied host MUST NOT match saved URL")
	}
	if sameServiceBaseURL("https://api.siliconflow.cn/v1", "") {
		t.Fatalf("empty saved URL must NOT allow secret reuse")
	}
}

func TestIssue12_WeComBodySignatureAndCardIdempotency(t *testing.T) {
	secret := "wecom-token-secret-2026"
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	nonce := "nonce-42"

	// 1. Plaintext POST body: signature MUST cover raw body, so replaying a header-only or different-body sig FAILS
	bodyA := []byte(`{"msgid":"m1","from":{"userid":"u1"},"text":{"content":"hello"}}`)
	bodyB := []byte(`{"from":{"userid":"u1"},"approval_id":"appr-high","approved":true}`)

	// Header-only signature (old buggy behavior with msgEncrypt="") must be REJECTED
	headerOnlySig := computeWeComSig(secret, ts, nonce, "")
	reqBad := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/channels/wecom/webhook?timestamp=%s&nonce=%s&msg_signature=%s", ts, nonce, headerOnlySig), bytes.NewReader(bodyB))
	if ok, _ := verifyIMWebhookSignature("wecom", secret, reqBad, bodyB); ok {
		t.Fatalf("expected header-only WeCom signature without body coverage to be REJECTED")
	}

	// Valid signature bound to bodyA must PASS for bodyA and FAIL when replayed with forged bodyB
	sigA := computeWeComSig(secret, ts, nonce, string(bodyA))
	reqGoodA := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/channels/wecom/webhook?timestamp=%s&nonce=%s&msg_signature=%s", ts, nonce, sigA), bytes.NewReader(bodyA))
	if ok, reason := verifyIMWebhookSignature("wecom", secret, reqGoodA, bodyA); !ok {
		t.Fatalf("expected valid WeCom body-bound signature to PASS, got reason=%q", reason)
	}
	reqReplayB := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/channels/wecom/webhook?timestamp=%s&nonce=%s&msg_signature=%s", ts, nonce, sigA), bytes.NewReader(bodyB))
	if ok, _ := verifyIMWebhookSignature("wecom", secret, reqReplayB, bodyB); ok {
		t.Fatalf("expected replayed WeCom signature on tampered body to be REJECTED")
	}

	// 2. XML <Encrypt> envelope: signature covers <Encrypt> value per WeCom spec
	xmlPayload := []byte(`<xml><ToUserName><![CDATA[corp1]]></ToUserName><Encrypt><![CDATA[CIPHERTEXT_BLOB_123]]></Encrypt></xml>`)
	xmlSig := computeWeComSig(secret, ts, nonce, "CIPHERTEXT_BLOB_123")
	reqXML := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/channels/wecom/webhook?timestamp=%s&nonce=%s&msg_signature=%s", ts, nonce, xmlSig), bytes.NewReader(xmlPayload))
	if ok, reason := verifyIMWebhookSignature("wecom", secret, reqXML, xmlPayload); !ok {
		t.Fatalf("expected valid WeCom XML Encrypt signature to PASS, got reason=%q", reason)
	}

	// 3. Card callbacks on all 3 platforms MUST produce non-empty deterministic MessageID for idempotency dedup
	fsCard, err := drivers.ParsePlatformWebhook("feishu", []byte(`{"event":{"operator":{"open_id":"ou_1"},"action":{"value":{"approval_id":"appr-1","approved":true}}}}`))
	if err != nil || fsCard.MessageID == "" {
		t.Fatalf("feishu card callback must carry non-empty MessageID, got %+v err=%v", fsCard, err)
	}
	dtCard, err := drivers.ParsePlatformWebhook("dingtalk", []byte(`{"senderStaffId":"staff-1","approval_id":"appr-2","approved":true}`))
	if err != nil || dtCard.MessageID == "" {
		t.Fatalf("dingtalk card callback must carry non-empty MessageID, got %+v err=%v", dtCard, err)
	}
	wcCard, err := drivers.ParsePlatformWebhook("wecom", []byte(`<xml><FromUserName>wc1</FromUserName><Event>template_card_event</Event><EventKey>approve:appr-3</EventKey></xml>`))
	if err != nil || wcCard.MessageID == "" {
		t.Fatalf("wecom card callback must carry non-empty MessageID, got %+v err=%v", wcCard, err)
	}
}

func TestIssue15_ClientIPAntiSpoofing(t *testing.T) {
	t.Setenv("CORPDOCK_TRUSTED_PROXIES", "172.18.0.0/24")
	// Direct untrusted public client attempting to rotate X-Forwarded-For MUST be pinned to RemoteAddr
	direct := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	direct.RemoteAddr = "198.51.100.77:54321"
	direct.Header.Set("X-Forwarded-For", "1.2.3.4")
	direct.Header.Set("X-Real-IP", "5.6.7.8")
	if got := extractClientIP(direct); got != "198.51.100.77" {
		t.Fatalf("untrusted direct peer must NOT spoof IP via XFF/X-Real-IP, got %q", got)
	}

	// Client behind trusted Docker proxy injecting spoofed leftmost XFF: rightmost non-trusted IP wins!
	proxied := httptest.NewRequest(http.MethodPost, "/api/v1/embed/em-1/chat", nil)
	proxied.RemoteAddr = "172.18.0.5:41000"
	proxied.Header.Set("X-Forwarded-For", "8.8.8.8, 203.0.113.42, 172.18.0.2")
	if got := extractClientIP(proxied); got != "203.0.113.42" {
		t.Fatalf("expected rightmost untrusted XFF 203.0.113.42, got %q", got)
	}
}

func TestIssue22_DSNHostBypassAndDeptScoping(t *testing.T) {
	// Non-super-admin bypass attempts via ?host=, ?hostaddr=, multi-host, key-value, socket, localhost
	blockedForDeptAdmin := []string{
		"postgres://ro:pw@safe.example.com:5432/db?host=postgres",
		"postgres://ro:pw@safe.example.com:5432/db?hostaddr=169.254.169.254",
		"postgres://ro:pw@safe.example.com,corpdock-postgres:5432/db",
		"postgres://ro:pw@localhost:5432/db",
		"host=postgres port=5432 dbname=corpdock",
		"host=/var/run/postgresql dbname=corpdock",
		"postgres://ro:pw@169.254.169.254:5432/db",
	}
	for _, dsn := range blockedForDeptAdmin {
		if err := validateDataSourceDSN(dsn, false); err == nil {
			t.Fatalf("expected dept_admin DSN to be BLOCKED: %s", dsn)
		}
	}
	// Cloud metadata blocked even for super_admin
	if err := validateDataSourceDSN("postgres://u:p@ok.example.com/db?host=169.254.169.254", true); err == nil {
		t.Fatalf("expected cloud metadata ?host= to be BLOCKED even for super_admin")
	}
	// Legitimate external DB allowed for dept_admin
	if err := validateDataSourceDSN("postgres://ro:pw@bi-prod.example.com:5432/analytics?sslmode=require", false); err != nil {
		t.Fatalf("expected external DB to pass for dept_admin: %v", err)
	}

	// Dept scoping for dept_admin vs super_admin
	deptAdmin := RequestPrincipal{UserID: "user-sales1", Role: "dept_admin", DepartmentID: "dept-sales"}
	gotDefault, err := sanitizeDataSourceDeptScope(deptAdmin, nil, false)
	if err != nil || len(gotDefault) != 1 || gotDefault[0] != "dept-sales" {
		t.Fatalf("expected dept_admin default scope [dept-sales], got %v err=%v", gotDefault, err)
	}
	if _, err := sanitizeDataSourceDeptScope(deptAdmin, []string{"dept-root"}, false); err == nil {
		t.Fatalf("dept_admin MUST NOT scope datasource to company-wide dept-root")
	}
	if _, err := sanitizeDataSourceDeptScope(deptAdmin, []string{"dept-fin"}, false); err == nil {
		t.Fatalf("dept_admin MUST NOT scope datasource to another department")
	}

	superAdmin := RequestPrincipal{UserID: "user-admin", Role: "super_admin", DepartmentID: "dept-root"}
	gotSuper, err := sanitizeDataSourceDeptScope(superAdmin, nil, false)
	if err != nil || len(gotSuper) != 1 || gotSuper[0] != "dept-root" {
		t.Fatalf("expected super_admin default scope [dept-root], got %v err=%v", gotSuper, err)
	}

	// Verify empty rerank JSON response returns error cleanly instead of panicking
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{}})
	}))
	defer ts.Close()
	reranker := &drivers.ExternalReranker{BaseURL: ts.URL, APIKey: "k", Model: "m"}
	_, rErr := reranker.Rerank(httptest.NewRequest(http.MethodPost, "/", nil).Context(), "q", []drivers.RankedHit{{ChunkID: "c1", Content: "a"}}, 1)
	if rErr == nil {
		t.Fatalf("expected error on empty rerank results")
	}
}
