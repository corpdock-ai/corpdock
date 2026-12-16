package api

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestSanitizeAndEncryptFailoverConfig(t *testing.T) {
	v := crypto.NewVault("test-master-secret-32-bytes-minimum-key")
	s := &Server{vault: v}
	enTrue := true
	th := 3
	cd := 90

	// 1. SSRF URL must be rejected
	_, err := s.sanitizeAndEncryptFailoverConfig(context.Background(), nil, "model-1", &failoverConfigInput{
		Enabled: &enTrue, FailureThreshold: &th, CooldownSeconds: &cd,
		Channels: []failoverChannelInput{
			{Label: "bad", Mode: "inline", BaseURL: "http://169.254.169.254/latest", APIKey: "sk-abc", Enabled: &enTrue},
		},
	})
	if err == nil {
		t.Fatalf("expected SSRF private metadata URL to be rejected")
	}

	// 2. Self-reference model_ref must be rejected
	_, err = s.sanitizeAndEncryptFailoverConfig(context.Background(), nil, "model-1", &failoverConfigInput{
		Enabled: &enTrue,
		Channels: []failoverChannelInput{
			{Label: "loop", Mode: "model_ref", RefModelID: "model-1", Enabled: &enTrue},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "自身") {
		t.Fatalf("expected self-reference rejection, got %v", err)
	}

	// 3. Valid inline channel encrypts key (no plaintext stored) and preserves key on blank update
	stored1, err := s.sanitizeAndEncryptFailoverConfig(context.Background(), nil, "model-1", &failoverConfigInput{
		Enabled: &enTrue, FailureThreshold: &th, CooldownSeconds: &cd,
		Channels: []failoverChannelInput{
			{ID: "ch-backup1", Label: "备用同模型渠道", Mode: "inline", BaseURL: "https://api.deepseek.com/v1", APIKey: "sk-super-secret-backup-key-999", ModelID: "deepseek-v4.1-flash", Enabled: &enTrue},
		},
	})
	if err != nil {
		t.Fatalf("expected valid config to succeed, got %v", err)
	}
	if strings.Contains(stored1, "sk-super-secret-backup-key-999") {
		t.Fatalf("plaintext API key leaked into stored JSON!")
	}

	// Edit with empty api_key should keep existing encrypted key
	stored2, err := s.sanitizeAndEncryptFailoverConfig(context.Background(), []byte(stored1), "model-1", &failoverConfigInput{
		Enabled: &enTrue, FailureThreshold: &th, CooldownSeconds: &cd,
		Channels: []failoverChannelInput{
			{ID: "ch-backup1", Label: "备用同模型渠道(已改名)", Mode: "inline", BaseURL: "https://api.deepseek.com/v1", APIKey: "", ModelID: "deepseek-chat", Enabled: &enTrue},
		},
	})
	if err != nil {
		t.Fatalf("blank key update failed: %v", err)
	}
	fc := drivers.ParseFailoverConfig([]byte(stored2))
	if len(fc.Channels) != 1 || fc.Channels[0].APIKeyEncrypted == "" {
		t.Fatalf("expected existing encrypted key preserved, got %+v", fc)
	}
	dec, _ := v.Decrypt(fc.Channels[0].APIKeyEncrypted)
	if dec != "sk-super-secret-backup-key-999" {
		t.Fatalf("preserved key mismatch: got %q", dec)
	}

	// API presentation must strip encrypted key and emit masked key
	presented := s.presentFailoverConfigForAPI(fc, map[string]modelSummaryBrief{})
	rawPres, _ := json.Marshal(presented)
	if strings.Contains(string(rawPres), "api_key_encrypted") || strings.Contains(string(rawPres), "sk-super-secret-backup-key-999") {
		t.Fatalf("sensitive key leaked into API presentation: %s", string(rawPres))
	}
}
