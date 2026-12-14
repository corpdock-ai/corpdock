package crypto

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"unicode"
)

const (
	pbkdf2Iterations = 120000
	pbkdf2KeyLen     = 32
	pbkdf2SaltLen    = 16
)

// pbkdf2SHA256 implements RFC 2898 PBKDF2-HMAC-SHA256 using Go stdlib only (zero external deps).
func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	hashLen := sha256.Size
	numBlocks := (keyLen + hashLen - 1) / hashLen
	dk := make([]byte, 0, numBlocks*hashLen)
	var blockBuf [4]byte

	for block := 1; block <= numBlocks; block++ {
		blockBuf[0] = byte(block >> 24)
		blockBuf[1] = byte(block >> 16)
		blockBuf[2] = byte(block >> 8)
		blockBuf[3] = byte(block)

		mac := hmac.New(sha256.New, password)
		mac.Write(salt)
		mac.Write(blockBuf[:])
		u := mac.Sum(nil)
		t := make([]byte, len(u))
		copy(t, u)

		for i := 2; i <= iter; i++ {
			mac.Reset()
			mac.Write(u)
			u = mac.Sum(u[:0])
			for j := range t {
				t[j] ^= u[j]
			}
		}
		dk = append(dk, t...)
	}
	return dk[:keyLen]
}

// ValidatePasswordPolicy enforces WeKnora-grade password strength:
// 8-32 characters, containing at least one letter and at least one digit, with no control/whitespace-only values.
func ValidatePasswordPolicy(password string) error {
	if strings.TrimSpace(password) == "" {
		return errors.New("密码不能为空")
	}
	runes := []rune(password)
	if len(runes) < 8 || len(runes) > 32 {
		return errors.New("密码长度需为 8-32 位字符")
	}
	var hasLetter, hasDigit bool
	for _, r := range runes {
		if unicode.IsControl(r) || unicode.IsSpace(r) {
			return errors.New("密码不能包含空格或控制字符")
		}
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
			hasLetter = true
		} else if r >= '0' && r <= '9' {
			hasDigit = true
		}
	}
	if !hasLetter || !hasDigit {
		return errors.New("密码必须同时包含字母和数字（8-32 位）")
	}
	return nil
}

// HashPassword derives a salted PBKDF2-HMAC-SHA256 password hash ("pbkdf2_sha256$120000$<saltHex>$<dkHex>").
func HashPassword(password string) (string, error) {
	if err := ValidatePasswordPolicy(password); err != nil {
		return "", err
	}
	salt := make([]byte, pbkdf2SaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	dk := pbkdf2SHA256([]byte(password), salt, pbkdf2Iterations, pbkdf2KeyLen)
	return fmt.Sprintf("pbkdf2_sha256$%d$%s$%s", pbkdf2Iterations, hex.EncodeToString(salt), hex.EncodeToString(dk)), nil
}

// VerifyPassword performs constant-time verification against a stored PBKDF2-HMAC-SHA256 hash.
func VerifyPassword(password, encoded string) bool {
	parts := strings.Split(strings.TrimSpace(encoded), "$")
	if len(parts) != 4 || parts[0] != "pbkdf2_sha256" {
		return false
	}
	iters, err := strconv.Atoi(parts[1])
	if err != nil || iters < 10000 || iters > 2000000 {
		return false
	}
	salt, err := hex.DecodeString(parts[2])
	if err != nil || len(salt) < 8 {
		return false
	}
	wantDK, err := hex.DecodeString(parts[3])
	if err != nil || len(wantDK) < 16 {
		return false
	}
	gotDK := pbkdf2SHA256([]byte(password), salt, iters, len(wantDK))
	return hmac.Equal(gotDK, wantDK)
}
