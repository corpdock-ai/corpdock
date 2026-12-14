package crypto

import (
	"strings"
	"testing"
)

func TestHashAndVerifyPassword(t *testing.T) {
	for _, bad := range []string{
		"",
		"short1",
		"onlylettersonly",
		"1234567890",
		"has space 123",
		"TooLongPassword123456789012345678901",
	} {
		if _, err := HashPassword(bad); err == nil {
			t.Fatalf("expected policy error for weak/invalid password %q", bad)
		}
	}
	h1, err := HashPassword("CorpDock#2026!")
	if err != nil {
		t.Fatalf("HashPassword err: %v", err)
	}
	h2, err := HashPassword("CorpDock#2026!")
	if err != nil {
		t.Fatalf("HashPassword 2 err: %v", err)
	}
	if !strings.HasPrefix(h1, "pbkdf2_sha256$120000$") {
		t.Fatalf("unexpected hash format: %s", h1)
	}
	if h1 == h2 {
		t.Fatalf("salted hashes for same password must differ")
	}
	if !VerifyPassword("CorpDock#2026!", h1) {
		t.Fatalf("valid password should verify")
	}
	if VerifyPassword("WrongPassword123", h1) {
		t.Fatalf("wrong password must fail")
	}
	if VerifyPassword("CorpDock#2026!", "corrupted$hash") {
		t.Fatalf("corrupted hash must fail")
	}
}
