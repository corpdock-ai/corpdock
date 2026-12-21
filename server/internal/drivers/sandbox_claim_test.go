package drivers

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
)

func TestCheckNewSandboxWorkspaceRejectsOrphan(t *testing.T) {
	sandbox := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	sessionID := "sess-orphan"
	if err := CheckNewSandboxWorkspace(sandbox, sessionID); err != nil {
		t.Fatalf("unused session ID rejected: %v", err)
	}
	if err := sandbox.UploadFile(context.Background(), sessionID, "uploads/file.txt", strings.NewReader("orphan")); err != nil {
		t.Fatal(err)
	}
	if err := CheckNewSandboxWorkspace(sandbox, sessionID); !errors.Is(err, db.ErrSessionAccessDenied) {
		t.Fatalf("orphan workspace became claimable: %v", err)
	}
}

func TestAgentRunRequiresExplicitUser(t *testing.T) {
	engine := &EinoAgentEngine{}
	events, err := engine.Run(context.Background(), core.RunRequest{Prompt: "test"})
	if err == nil || events != nil {
		t.Fatal("agent run without identity must fail before accessing configuration")
	}
}
