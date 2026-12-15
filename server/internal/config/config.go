package config

import (
	"os"
	"path/filepath"
)

// Config holds runtime configuration for CorpDock server and its pluggable drivers.
type Config struct {
	Port                 string
	DatabaseURL          string
	MasterKey            string
	AuthMode             string // required (default strict JWT) | optional (explicit dev override)
	AllowRegistration    bool   // CORPDOCK_ALLOW_REGISTRATION (default true, admin-configurable)
	DefaultAdminPassword string // CORPDOCK_DEFAULT_ADMIN_PASSWORD (initial password for seeded accounts without password_hash)
	WorkspaceRoot        string
	AgentDriver          string
	SandboxDriver        string
	KnowledgeDriver      string
	ParserDriver         string
	DocReaderAddr        string
	DocReaderAuthToken   string
	EmbeddingDriver      string
	SandboxImage         string
	LLMBaseURL           string
	LLMAPIKey            string
	LLMModel             string
	StorageProvider      string
	S3Endpoint           string
	S3Region             string
	S3Bucket             string
	S3AccessKey          string
	S3SecretKey          string
	S3UseSSL             bool
	S3ForcePathStyle     bool
	S3ConsoleURL         string
	LocalObjectRoot      string
}

func Load() Config {
	cwd, _ := os.Getwd()
	defaultWS := filepath.Join(cwd, "data", "workspaces")
	defaultObj := filepath.Join(cwd, "data", "objects")
	return Config{
		Port:                 envOr("CORPDOCK_PORT", "8080"),
		DatabaseURL:          envOr("DATABASE_URL", "postgres://corpdock:corpdock@localhost:5432/corpdock?sslmode=disable"),
		MasterKey:            envOr("CORPDOCK_MASTER_KEY", "corpdock-dev-master-key-change-me"),
		AuthMode:             envOr("CORPDOCK_AUTH_MODE", "required"),
		AllowRegistration:    os.Getenv("CORPDOCK_ALLOW_REGISTRATION") != "false",
		DefaultAdminPassword: envOr("CORPDOCK_DEFAULT_ADMIN_PASSWORD", "CorpDock2026"),
		WorkspaceRoot:        envOr("CORPDOCK_WORKSPACE_ROOT", defaultWS),
		AgentDriver:          envOr("CORPDOCK_AGENT_DRIVER", "eino"),
		SandboxDriver:        envOr("CORPDOCK_SANDBOX_DRIVER", "docker"),
		KnowledgeDriver:      envOr("CORPDOCK_KNOWLEDGE_DRIVER", "pgvector"),
		ParserDriver:         envOr("CORPDOCK_PARSER_DRIVER", "weknora-docreader"),
		DocReaderAddr:        envOr("DOCREADER_ADDR", "docreader:50051"),
		DocReaderAuthToken:   envOr("DOCREADER_AUTH_TOKEN", "corpdock-docreader-secret-token-2026"),
		EmbeddingDriver:      envOr("CORPDOCK_EMBEDDING_DRIVER", "openai-compat"),
		SandboxImage:         envOr("CORPDOCK_SANDBOX_IMAGE", "corpdock/sandbox:latest"),
		LLMBaseURL:           envOr("LLM_BASE_URL", "https://api.deepseek.com/v1"),
		LLMAPIKey:            envOr("LLM_API_KEY", ""),
		LLMModel:             envOr("LLM_MODEL", "deepseek-chat"),
		StorageProvider:      envOr("STORAGE_PROVIDER", "rustfs"),
		S3Endpoint:           envOr("S3_ENDPOINT", "localhost:9000"),
		S3Region:             envOr("S3_REGION", "us-east-1"),
		S3Bucket:             envOr("S3_BUCKET", "corpdock"),
		S3AccessKey:          envOr("S3_ACCESS_KEY", "corpdockadmin"),
		S3SecretKey:          envOr("S3_SECRET_KEY", "corpdocksecret123"),
		S3UseSSL:             os.Getenv("S3_USE_SSL") == "true",
		S3ForcePathStyle:     os.Getenv("S3_FORCE_PATH_STYLE") != "false",
		S3ConsoleURL:         envOr("S3_CONSOLE_URL", "http://127.0.0.1:9001"),
		LocalObjectRoot:      envOr("CORPDOCK_OBJECT_ROOT", defaultObj),
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
