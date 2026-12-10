package crypto

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestVaultEdgeCasesAndMask(t *testing.T) {
	// Empty masterSecret falls back safely to default derived key
	v := NewVault("")
	if out, err := v.Encrypt(""); err != nil || out != "" {
		t.Fatalf("empty Encrypt = (%q, %v)", out, err)
	}
	if out, err := v.Decrypt(""); err != nil || out != "" {
		t.Fatalf("empty Decrypt = (%q, %v)", out, err)
	}

	// Corrupt base64, short ciphertext, and tampered GCM authentication tag must fail
	if _, err := v.Decrypt("!!!not-base64!!!"); err == nil {
		t.Fatalf("expected invalid base64 error")
	}
	if _, err := v.Decrypt(base64.StdEncoding.EncodeToString([]byte("short"))); err == nil {
		t.Fatalf("expected short ciphertext error")
	}
	ct, err := v.Encrypt("top-secret-token")
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	raw, _ := base64.StdEncoding.DecodeString(ct)
	raw[len(raw)-1] ^= 0xFF
	if _, err := v.Decrypt(base64.StdEncoding.EncodeToString(raw)); err == nil {
		t.Fatalf("expected GCM auth failure on tampered ciphertext")
	}

	// Cross-key decrypt must fail
	other := NewVault("different-master-secret-key")
	if _, err := other.Decrypt(ct); err == nil {
		t.Fatalf("expected decrypt failure with wrong master key")
	}

	// Mask edge cases
	if Mask("") != "" {
		t.Fatalf("Mask empty should be empty")
	}
	if Mask("12345678") != "****" {
		t.Fatalf("Mask short secret = %q", Mask("12345678"))
	}
	if got := Mask("abcd12345678wxyz"); got != "abcd****wxyz" {
		t.Fatalf("Mask long secret = %q", got)
	}
}

func TestPasswordEdgeCases(t *testing.T) {
	if _, err := HashPassword("   "); err == nil {
		t.Fatalf("expected error on blank password")
	}
	h, err := HashPassword("CorpDock!2026")
	if err != nil || !strings.HasPrefix(h, "pbkdf2_sha256$") {
		t.Fatalf("unexpected hash: (%q, %v)", h, err)
	}
	if !VerifyPassword("CorpDock!2026", h) {
		t.Fatalf("valid password failed verification")
	}
	for _, malformed := range []string{
		"",
		"plain-text-not-hashed",
		"bcrypt$10$salt$hash",
		"pbkdf2_sha256$notanumber$salt$hash",
		"pbkdf2_sha256$1000$!!!badhex!!!$hash",
		"pbkdf2_sha256$1000$00112233$!!!badhex!!!",
		"pbkdf2_sha256$0$00112233$00112233",
	} {
		if VerifyPassword("CorpDock!2026", malformed) {
			t.Errorf("malformed hash %q must not verify", malformed)
		}
	}
}
