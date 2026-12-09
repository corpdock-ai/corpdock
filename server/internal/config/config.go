package config

import (
	"os"
	"path/filepath"
)

// Config holds runtime configuration for CorpDock server and its pluggable drivers.
type Config struct {
	Port            string
	DatabaseURL     string
	MasterKey       string
	WorkspaceRoot   string
	AgentDriver     string
	SandboxDriver   string
	KnowledgeDriver string
	ParserDriver    string
	EmbeddingDriver string
	SandboxImage    string
	LLMBaseURL      string
	LLMAPIKey       string
	LLMModel        string
}

func Load() Config {
	cwd, _ := os.Getwd()
	defaultWS := filepath.Join(cwd, "data", "workspaces")
	return Config{
		Port:            envOr("CORPDOCK_PORT", "8080"),
		DatabaseURL:     envOr("DATABASE_URL", "postgres://corpdock:corpdock@localhost:5432/corpdock?sslmode=disable"),
		MasterKey:       envOr("CORPDOCK_MASTER_KEY", "corpdock-dev-master-key-change-me"),
		WorkspaceRoot:   envOr("CORPDOCK_WORKSPACE_ROOT", defaultWS),
		AgentDriver:     envOr("CORPDOCK_AGENT_DRIVER", "eino"),
		SandboxDriver:   envOr("CORPDOCK_SANDBOX_DRIVER", "docker"),
		KnowledgeDriver: envOr("CORPDOCK_KNOWLEDGE_DRIVER", "pgvector"),
		ParserDriver:    envOr("CORPDOCK_PARSER_DRIVER", "markitdown"),
		EmbeddingDriver: envOr("CORPDOCK_EMBEDDING_DRIVER", "openai-compat"),
		SandboxImage:    envOr("CORPDOCK_SANDBOX_IMAGE", "corpdock/sandbox:latest"),
		LLMBaseURL:      envOr("LLM_BASE_URL", "https://api.deepseek.com/v1"),
		LLMAPIKey:       envOr("LLM_API_KEY", ""),
		LLMModel:        envOr("LLM_MODEL", "deepseek-chat"),
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
