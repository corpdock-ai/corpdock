//go:build unix

package drivers

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestSandboxSpecialFilesAreNotListedOrDownloaded(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	ws, err := sb.ensureWorkspace("sess-fifo")
	if err != nil {
		t.Fatal(err)
	}
	if err := unix.Mkfifo(filepath.Join(ws, "outputs", "stream"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "outputs", "report.txt"), []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	files, err := sb.ListOutputs(ctx, "sess-fifo")
	if err != nil || len(files) != 1 || files[0] != "report.txt" {
		t.Fatalf("unexpected output files %v (%v)", files, err)
	}
	done := make(chan error, 1)
	go func() {
		rc, err := sb.DownloadFile(ctx, "sess-fifo", "outputs/stream")
		if rc != nil {
			rc.Close()
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("FIFO was treated as a downloadable regular file")
		}
	case <-time.After(time.Second):
		t.Fatal("attempting to read a FIFO blocked the host")
	}
}
