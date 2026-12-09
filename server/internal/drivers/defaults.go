package drivers

import (
	"context"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

// EinoAgentStub is the v0.1 placeholder for the CloudWeGo Eino ADK AgentEngine driver.
type EinoAgentStub struct{}

func (e *EinoAgentStub) Name() string { return "eino (CloudWeGo Eino ADK)" }

func (e *EinoAgentStub) Run(ctx context.Context, req core.RunRequest) (<-chan core.AgentEvent, error) {
	ch := make(chan core.AgentEvent, 8)
	go func() {
		defer close(ch)
		steps := []core.AgentEvent{
			{
				Type:      core.EventThinking,
				Content:   fmt.Sprintf("已接收来自 [%s] 的任务，正在规划执行步骤并检查部门权限与可用 Skill...", req.Channel),
				Timestamp: time.Now(),
			},
			{
				Type:      core.EventToolCall,
				Content:   "sandbox.exec",
				Metadata:  map[string]any{"runtime": "docker", "workspace": "/workspace", "cmd": "python3 analyze.py"},
				Timestamp: time.Now(),
			},
			{
				Type:      core.EventMessage,
				Content:   fmt.Sprintf("CorpDock v0.1 骨架已连通！你输入的任务是：「%s」。下一步接入 CloudWeGo Eino + Docker SDK 后，我将直接在隔离沙箱中执行脚本并交付文件。", req.Prompt),
				Timestamp: time.Now(),
			},
			{
				Type:      core.EventDone,
				Timestamp: time.Now(),
			},
		}
		for _, ev := range steps {
			select {
			case <-ctx.Done():
				return
			case ch <- ev:
				time.Sleep(180 * time.Millisecond)
			}
		}
	}()
	return ch, nil
}

func (e *EinoAgentStub) Resume(ctx context.Context, checkpointID string, approved bool, reviewerID string) (<-chan core.AgentEvent, error) {
	ch := make(chan core.AgentEvent, 2)
	go func() {
		defer close(ch)
		status := "已拒绝"
		if approved {
			status = "已批准并恢复执行"
		}
		ch <- core.AgentEvent{
			Type:      core.EventMessage,
			Content:   fmt.Sprintf("审批单 %s 由 %s 处理：%s", checkpointID, reviewerID, status),
			Timestamp: time.Now(),
		}
		ch <- core.AgentEvent{Type: core.EventDone, Timestamp: time.Now()}
	}()
	return ch, nil
}

// DockerSandboxStub is the v0.1 placeholder for the Docker Go SDK SandboxRuntime driver.
type DockerSandboxStub struct{}

func (d *DockerSandboxStub) Name() string { return "docker (Docker SDK)" }
func (d *DockerSandboxStub) Create(ctx context.Context, sessionID, image string) (string, error) {
	return "rt-" + sessionID, nil
}
func (d *DockerSandboxStub) Exec(ctx context.Context, runtimeID string, cmd []string) (core.ExecResult, error) {
	return core.ExecResult{ExitCode: 0, Stdout: "stub exec ok: " + strings.Join(cmd, " ")}, nil
}
func (d *DockerSandboxStub) UploadFile(ctx context.Context, runtimeID, remotePath string, content io.Reader) error {
	return nil
}
func (d *DockerSandboxStub) DownloadFile(ctx context.Context, runtimeID, remotePath string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader("")), nil
}
func (d *DockerSandboxStub) ListOutputs(ctx context.Context, runtimeID string) ([]string, error) {
	return []string{}, nil
}
func (d *DockerSandboxStub) Destroy(ctx context.Context, runtimeID string) error { return nil }

// PGVectorStub is the v0.1 placeholder for the PostgreSQL pgvector KnowledgeEngine driver.
type PGVectorStub struct{}

func (p *PGVectorStub) Name() string { return "pgvector (PostgreSQL 17)" }
func (p *PGVectorStub) IndexMarkdown(ctx context.Context, kbID, docID, markdown string, deptIDs []string) error {
	return nil
}
func (p *PGVectorStub) Search(ctx context.Context, query string, userDeptIDs []string, topK int) ([]core.KnowledgeHit, error) {
	return []core.KnowledgeHit{}, nil
}

// MarkItDownStub is the v0.1 placeholder for the MarkItDown DocParser driver.
type MarkItDownStub struct{}

func (m *MarkItDownStub) Name() string { return "markitdown (Sandbox CLI)" }
func (m *MarkItDownStub) ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error) {
	return "", nil
}

// OpenAIEmbeddingStub is the v0.1 placeholder for an OpenAI-compatible EmbeddingProvider (Qwen / BGE-M3 / Ollama).
type OpenAIEmbeddingStub struct{}

func (e *OpenAIEmbeddingStub) Name() string    { return "openai-compat (BGE-M3 / Qwen / Ollama)" }
func (e *OpenAIEmbeddingStub) Dimensions() int { return 1024 }
func (e *OpenAIEmbeddingStub) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	out := make([][]float32, len(texts))
	for i := range texts {
		out[i] = make([]float32, 1024)
	}
	return out, nil
}
