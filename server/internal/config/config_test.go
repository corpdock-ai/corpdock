package config

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadDefaults(t *testing.T) {
	// Ensure overridden keys are cleared for clean default assertion
	for _, k := range []string{
		"CORPDOCK_PORT", "DATABASE_URL", "CORPDOCK_MASTER_KEY", "CORPDOCK_AUTH_MODE",
		"CORPDOCK_ALLOW_REGISTRATION", "CORPDOCK_DEFAULT_ADMIN_PASSWORD",
		"CORPDOCK_WORKSPACE_ROOT", "CORPDOCK_AGENT_DRIVER", "CORPDOCK_SANDBOX_DRIVER",
		"CORPDOCK_KNOWLEDGE_DRIVER", "CORPDOCK_PARSER_DRIVER", "DOCREADER_ADDR",
		"DOCREADER_AUTH_TOKEN", "CORPDOCK_EMBEDDING_DRIVER", "CORPDOCK_SANDBOX_IMAGE",
		"LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "STORAGE_PROVIDER",
		"S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY",
		"S3_USE_SSL", "S3_FORCE_PATH_STYLE", "S3_CONSOLE_URL", "CORPDOCK_OBJECT_ROOT",
	} {
		t.Setenv(k, "")
	}

	cfg := Load()
	if cfg.Port != "8080" {
		t.Fatalf("Port = %q, want 8080", cfg.Port)
	}
	if cfg.AuthMode != "required" {
		t.Fatalf("AuthMode = %q, want required", cfg.AuthMode)
	}
	if !cfg.AllowRegistration {
		t.Fatalf("expected AllowRegistration=true by default")
	}
	if cfg.DefaultAdminPassword != "CorpDock2026" {
		t.Fatalf("DefaultAdminPassword = %q, want CorpDock2026", cfg.DefaultAdminPassword)
	}
	if cfg.AgentDriver != "eino" || cfg.SandboxDriver != "docker" || cfg.KnowledgeDriver != "pgvector" {
		t.Fatalf("unexpected default core drivers: %+v", cfg)
	}
	if cfg.ParserDriver != "weknora-docreader" || cfg.StorageProvider != "rustfs" {
		t.Fatalf("unexpected parser/storage defaults: %+v", cfg)
	}
	if cfg.S3UseSSL {
		t.Fatalf("expected S3UseSSL=false by default")
	}
	if !cfg.S3ForcePathStyle {
		t.Fatalf("expected S3ForcePathStyle=true by default")
	}
	if !strings.HasSuffix(cfg.WorkspaceRoot, filepath.Join("data", "workspaces")) {
		t.Fatalf("unexpected default WorkspaceRoot=%q", cfg.WorkspaceRoot)
	}
	if !strings.HasSuffix(cfg.LocalObjectRoot, filepath.Join("data", "objects")) {
		t.Fatalf("unexpected default LocalObjectRoot=%q", cfg.LocalObjectRoot)
	}
}

func TestLoadOverrides(t *testing.T) {
	t.Setenv("CORPDOCK_PORT", "9090")
	t.Setenv("CORPDOCK_AUTH_MODE", "required")
	t.Setenv("STORAGE_PROVIDER", "aliyun-oss")
	t.Setenv("S3_USE_SSL", "true")
	t.Setenv("S3_FORCE_PATH_STYLE", "false")
	t.Setenv("S3_BUCKET", "prod-docs")
	t.Setenv("LLM_MODEL", "deepseek-v4.1-flash")

	cfg := Load()
	if cfg.Port != "9090" || cfg.AuthMode != "required" || cfg.StorageProvider != "aliyun-oss" {
		t.Fatalf("overrides not respected: %+v", cfg)
	}
	if !cfg.S3UseSSL {
		t.Fatalf("expected S3UseSSL=true")
	}
	if cfg.S3ForcePathStyle {
		t.Fatalf("expected S3ForcePathStyle=false")
	}
	if cfg.S3Bucket != "prod-docs" || cfg.LLMModel != "deepseek-v4.1-flash" {
		t.Fatalf("expected bucket/model overrides, got %+v", cfg)
	}
}
