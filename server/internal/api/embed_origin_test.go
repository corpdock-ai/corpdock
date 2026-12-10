package api

import "testing"

func TestIsOriginAllowed(t *testing.T) {
	if !isOriginAllowed("https://oa.company.cn", []string{"*"}) {
		t.Fatalf("wildcard should allow any origin")
	}
	if !isOriginAllowed("", []string{"*"}) {
		t.Fatalf("wildcard should allow empty origin")
	}
	if !isOriginAllowed("https://oa.company.cn/", []string{"https://oa.company.cn"}) {
		t.Fatalf("trailing slash origin should match")
	}
	if isOriginAllowed("https://evil.attacker.com", []string{"https://oa.company.cn", "https://erp.company.cn"}) {
		t.Fatalf("unlisted origin must be blocked")
	}
	if isOriginAllowed("", []string{"https://oa.company.cn"}) {
		t.Fatalf("missing origin should be blocked when strict whitelist configured")
	}
}

func TestMaskEmbedToken(t *testing.T) {
	got := maskEmbedToken("em_1234567890abcdef1234567890abcdef")
	if got != "em_123****cdef" {
		t.Fatalf("unexpected masked token: %q", got)
	}
}
