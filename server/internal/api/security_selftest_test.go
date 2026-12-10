package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandleSecuritySelfTest_DLPAndSSRF(t *testing.T) {
	s := &Server{}
	payload := map[string]string{
		"text": "手机号 13900001234 阿里云 LTAI5tDemoKey1234567890 腾讯云 AKIDDemoSecretId1234567890 企坞 cd_sk_1234567890abcdef123456",
		"url":  "http://corpdock-rustfs:9000",
	}
	raw, _ := json.Marshal(payload)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/security/self-test", bytes.NewReader(raw))
	rec := httptest.NewRecorder()
	s.handleSecuritySelfTest(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var out struct {
		DLP struct {
			Redacted  string         `json:"redacted"`
			Hits      int            `json:"hits"`
			Breakdown map[string]int `json:"breakdown"`
		} `json:"dlp"`
		SSRF struct {
			ExternalAllowed bool   `json:"external_crawl_allowed"`
			ServiceAllowed  bool   `json:"service_endpoint_allowed"`
			ServiceMessage  string `json:"service_endpoint_message"`
		} `json:"ssrf"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}
	if out.DLP.Hits != 4 || out.DLP.Breakdown["phones"] != 1 || out.DLP.Breakdown["secret_tokens"] != 3 {
		t.Fatalf("unexpected DLP result: %+v", out.DLP)
	}
	if strings.Contains(out.DLP.Redacted, "LTAI5tDemoKey1234567890") || strings.Contains(out.DLP.Redacted, "13900001234") {
		t.Fatalf("sensitive values leaked in redacted output: %s", out.DLP.Redacted)
	}
	if out.SSRF.ExternalAllowed || out.SSRF.ServiceAllowed {
		t.Fatalf("expected corpdock-rustfs to be blocked by both SSRF guards, got %+v", out.SSRF)
	}
}
