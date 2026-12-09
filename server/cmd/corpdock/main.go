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
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func main() {
	cfg := config.Load()

	reg := core.NewRegistry()
	reg.Agent = &drivers.EinoAgentStub{}
	reg.Sandbox = &drivers.DockerSandboxStub{}
	reg.Knowledge = &drivers.PGVectorStub{}
	reg.Parser = &drivers.MarkItDownStub{}
	reg.Embedding = &drivers.OpenAIEmbeddingStub{}

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api.NewServer(reg),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("CorpDock server listening on :%s (agent=%s, sandbox=%s, rag=%s)",
			cfg.Port, cfg.AgentDriver, cfg.SandboxDriver, cfg.KnowledgeDriver)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server failed: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
	log.Println("CorpDock server stopped cleanly")
}
