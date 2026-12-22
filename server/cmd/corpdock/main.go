package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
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
	if initialized, pErr := store.EnsureInitialPasswords(ctx, cfg.DefaultAdminPassword); pErr != nil {
		log.Printf("WARN: EnsureInitialPasswords failed: %v", pErr)
	} else if initialized > 0 {
		log.Printf("Initialized PBKDF2-HMAC-SHA256 login passwords for %d legacy/seeded account(s) (must_change_password=true).", initialized)
	}

	vault := crypto.NewVault(cfg.MasterKey)
	if err := gov.EncryptLegacyAutomationTargets(ctx, store, vault); err != nil {
		log.Fatal("could not encrypt legacy automation webhooks; check database access and vault configuration")
	}

	var sb core.SandboxRuntime
	dockerSB, err := drivers.NewDockerSandbox(cfg.WorkspaceRoot, cfg.SandboxImage)
	if err != nil {
		log.Printf("WARN: Docker SDK unavailable (%v), falling back to stub sandbox", err)
		sb = &drivers.DockerSandboxStub{}
	} else {
		sb = dockerSB
		idleMins := 15
		if v, err := strconv.Atoi(os.Getenv("CORPDOCK_SANDBOX_IDLE_MINUTES")); err == nil && v > 0 {
			idleMins = v
		}
		dockerSB.StartIdleSweeper(ctx, 2*time.Minute, time.Duration(idleMins)*time.Minute, func(containerID, sessionID string) {
			_, _ = store.Pool.Exec(context.Background(), `UPDATE runtimes SET status='reaped', last_active_at=NOW() WHERE container_id=$1 OR session_id=$2`, containerID, sessionID)
		})
		log.Printf("Docker SDK SandboxRuntime ready (workspace=%s, image=%s, idle_reap=%dm)", cfg.WorkspaceRoot, cfg.SandboxImage, idleMins)
	}

	emb := &drivers.OpenAICompatEmbedding{
		BaseURL: os.Getenv("EMBEDDING_BASE_URL"),
		APIKey:  os.Getenv("EMBEDDING_API_KEY"),
		Model:   os.Getenv("EMBEDDING_MODEL"),
		Dims:    1024,
	}
	kb := drivers.NewPGKnowledgeEngine(store, emb).WithVault(vault)
	objStore := drivers.NewDynamicObjectStore(ctx, cfg, store, vault)
	if err := objStore.HealthCheck(ctx); err != nil {
		log.Printf("WARN: ObjectStore (%s) initial check: %v (will retry / fallback transparently)", objStore.Name(), err)
	} else {
		log.Printf("ObjectStore ready: %s", objStore.Name())
	}
	multimodal := drivers.NewOpenAIMultimodalProcessor(store, vault)
	parser := drivers.NewWeKnoraDocReaderParser(cfg.DocReaderAddr, cfg.DocReaderAuthToken, store, objStore).
		WithVault(vault).
		WithMultimodal(multimodal)
	chunker := drivers.NewAdaptiveChunker()
	reranker := drivers.NewCompositeReranker(store, vault)
	log.Printf("DocParser ready: %s | Chunker: %s | Reranker: %s", parser.Name(), chunker.Name(), reranker.Name())
	billing := gov.NewBillingEngine(store).WithVault(vault)
	exporter := observability.NewExporter(store)
	agentEngine := drivers.NewEinoAgentEngine(cfg, store, vault, sb, kb, billing, exporter).WithObjectStore(objStore)
	scheduler := gov.NewAutomationScheduler(store, agentEngine).WithVault(vault)
	scheduler.Start(ctx)
	defer scheduler.Stop()

	reg := core.NewRegistry()
	reg.Agent = agentEngine
	reg.Sandbox = sb
	reg.Knowledge = kb
	reg.Parser = parser
	reg.Embedding = emb
	reg.Storage = objStore
	reg.Chunker = chunker
	reg.Reranker = reranker
	reg.Multimodal = multimodal

	workerCtx, stopWorkers := context.WithCancel(ctx)
	defer stopWorkers()
	api.StartUploadWorkers(workerCtx, store, reg)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api.NewServer(cfg, store, vault, reg, billing, exporter, scheduler),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("CorpDock v0.1.214 listening on :%s (agent=%s, sandbox=%s, rag=%s, parser=%s, storage=%s, auth_mode=%s, registration=%v)",
			cfg.Port, reg.Agent.Name(), reg.Sandbox.Name(), reg.Knowledge.Name(), reg.Parser.Name(), reg.Storage.Name(), cfg.AuthMode, cfg.AllowRegistration)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server failed: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	stopWorkers()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	log.Println("CorpDock server stopped cleanly")
}
