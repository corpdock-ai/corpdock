package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/api"
	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/gov"
	"github.com/corpdock-ai/corpdock/server/internal/observability"
)

func main() {
	cfg := config.Load()
	ctx := context.Background()

	store, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("connect postgres failed: %v", err)
	}
	defer store.Close()
	log.Println("PostgreSQL 17 (pgvector) connected, migrated, and seeded.")

	vault := crypto.NewVault(cfg.MasterKey)

	var sb core.SandboxRuntime
	dockerSB, err := drivers.NewDockerSandbox(cfg.WorkspaceRoot, cfg.SandboxImage)
	if err != nil {
		log.Printf("WARN: Docker SDK unavailable (%v), falling back to stub sandbox", err)
		sb = &drivers.DockerSandboxStub{}
	} else {
		sb = dockerSB
		log.Printf("Docker SDK SandboxRuntime ready (workspace=%s, image=%s)", cfg.WorkspaceRoot, cfg.SandboxImage)
	}

	emb := &drivers.OpenAICompatEmbedding{
		BaseURL: os.Getenv("EMBEDDING_BASE_URL"),
		APIKey:  os.Getenv("EMBEDDING_API_KEY"),
		Model:   os.Getenv("EMBEDDING_MODEL"),
		Dims:    1024,
	}
	parser := &drivers.PluggableDocParser{
		Driver:       cfg.ParserDriver,
		Endpoint:     os.Getenv("DOC_PARSER_ENDPOINT"),
		Sandbox:      sb,
		SandboxImage: cfg.SandboxImage,
	}
	kb := drivers.NewPGKnowledgeEngine(store, emb).WithVault(vault)
	billing := gov.NewBillingEngine(store)
	exporter := observability.NewExporter(store)
	agentEngine := drivers.NewEinoAgentEngine(cfg, store, vault, sb, kb, billing, exporter)
	scheduler := gov.NewAutomationScheduler(store, agentEngine)
	scheduler.Start(ctx)
	defer scheduler.Stop()

	reg := core.NewRegistry()
	reg.Agent = agentEngine
	reg.Sandbox = sb
	reg.Knowledge = kb
	reg.Parser = parser
	reg.Embedding = emb

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api.NewServer(cfg, store, vault, reg, billing, exporter, scheduler),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("CorpDock v0.3.0 listening on :%s (agent=%s, sandbox=%s, rag=%s, parser=%s)",
			cfg.Port, reg.Agent.Name(), reg.Sandbox.Name(), reg.Knowledge.Name(), reg.Parser.Name())
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server failed: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	log.Println("CorpDock server stopped cleanly")
}
