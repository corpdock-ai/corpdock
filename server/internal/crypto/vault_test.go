package crypto

import "testing"

func TestVaultEncryptDecryptAndMask(t *testing.T) {
	v := NewVault("test-enterprise-master-secret")
	secret := "sk-live-corpdock-998877665544332211"

	enc, err := v.Encrypt(secret)
	if err != nil {
		t.Fatalf("encrypt failed: %v", err)
	}
	if enc == secret || enc == "" {
		t.Fatalf("expected encrypted ciphertext, got %q", enc)
	}

	dec, err := v.Decrypt(enc)
	if err != nil {
		t.Fatalf("decrypt failed: %v", err)
	}
	if dec != secret {
		t.Fatalf("roundtrip mismatch: want %q, got %q", secret, dec)
	}

	if got := Mask(secret); got != "sk-l****2211" {
		t.Fatalf("unexpected mask: %q", got)
	}
}
