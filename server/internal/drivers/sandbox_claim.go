package drivers

import (
	"errors"
	"os"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
)

// CheckNewSandboxWorkspace blocks reuse of a filesystem workspace whose former
// owner cannot be established from the session table.
func CheckNewSandboxWorkspace(sandbox core.SandboxRuntime, sessionID string) error {
	runtime, ok := sandbox.(interface{ WorkspaceDir(string) string })
	if !ok {
		return nil
	}
	_, err := os.Lstat(runtime.WorkspaceDir(sessionID))
	if err == nil {
		return db.ErrSessionAccessDenied
	}
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
