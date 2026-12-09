package config

import "os"

// Config holds runtime configuration for CorpDock server and its pluggable drivers.
type Config struct {
	Port            string
	DatabaseURL     string
	AgentDriver     string
	SandboxDriver   string
	KnowledgeDriver string
	ParserDriver    string
	EmbeddingDriver string
	SandboxImage    string
}

func Load() Config {
	return Config{
		Port:            envOr("CORPDOCK_PORT", "8080"),
		DatabaseURL:     envOr("DATABASE_URL", "postgres://corpdock:corpdock@localhost:5432/corpdock?sslmode=disable"),
		AgentDriver:     envOr("CORPDOCK_AGENT_DRIVER", "eino"),
		SandboxDriver:   envOr("CORPDOCK_SANDBOX_DRIVER", "docker"),
		KnowledgeDriver: envOr("CORPDOCK_KNOWLEDGE_DRIVER", "pgvector"),
		ParserDriver:    envOr("CORPDOCK_PARSER_DRIVER", "markitdown"),
		EmbeddingDriver: envOr("CORPDOCK_EMBEDDING_DRIVER", "openai-compat"),
		SandboxImage:    envOr("CORPDOCK_SANDBOX_IMAGE", "corpdock/sandbox:latest"),
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
