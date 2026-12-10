package drivers

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestLimitedBufferTruncationAndDrain(t *testing.T) {
	t.Run("within limit", func(t *testing.T) {
		lb := newLimitedBuffer(16)
		n, err := lb.Write([]byte("hello world"))
		if err != nil || n != 11 {
			t.Fatalf("Write() = (%d, %v), want (11, nil)", n, err)
		}
		if lb.truncated {
			t.Fatalf("expected truncated=false")
		}
		if got := lb.String(); got != "hello world" {
			t.Fatalf("String() = %q, want %q", got, "hello world")
		}
	})

	t.Run("overflow drains silently and marks truncated", func(t *testing.T) {
		lb := newLimitedBuffer(10)
		n1, err1 := lb.Write([]byte("0123456"))
		n2, err2 := lb.Write([]byte("789ABCDEF"))
		n3, err3 := lb.Write([]byte("more-ignored-data"))
		if err1 != nil || n1 != 7 || err2 != nil || n2 != 9 || err3 != nil || n3 != 17 {
			t.Fatalf("unexpected write results: (%d,%v) (%d,%v) (%d,%v)", n1, err1, n2, err2, n3, err3)
		}
		if !lb.truncated {
			t.Fatalf("expected truncated=true")
		}
		got := lb.String()
		if !strings.HasPrefix(got, "0123456789\n... [output truncated at 10 bytes]") {
			t.Fatalf("unexpected truncated String(): %q", got)
		}
	})

	t.Run("default limit when non-positive", func(t *testing.T) {
		lb := newLimitedBuffer(0)
		if lb.limit != maxSandboxOutputBytes {
			t.Fatalf("limit = %d, want %d", lb.limit, maxSandboxOutputBytes)
		}
		n, err := lb.Write(nil)
		if err != nil || n != 0 {
			t.Fatalf("empty Write = (%d, %v), want (0, nil)", n, err)
		}
	})
}

func TestSanitizeIDAndSafeJoin(t *testing.T) {
	if got := sanitizeID("../../../etc/passwd"); got != "etcpasswd" {
		t.Fatalf("sanitizeID traversal = %q, want etcpasswd", got)
	}
	if got := sanitizeID("!!!"); got != "default" {
		t.Fatalf("sanitizeID empty-after-filter = %q, want default", got)
	}
	long := strings.Repeat("a", 80)
	if got := sanitizeID(long); len(got) != 48 {
		t.Fatalf("sanitizeID len = %d, want 48", len(got))
	}

	root := "/tmp/ws-test"
	if p, err := safeJoin(root, "/workspace/outputs/report.xlsx"); err != nil || p != "/tmp/ws-test/outputs/report.xlsx" {
		t.Fatalf("safeJoin valid = (%q, %v)", p, err)
	}
	if _, err := safeJoin(root, "../../etc/shadow"); err == nil {
		t.Fatalf("expected traversal error for ../../etc/shadow")
	}
	if _, err := safeJoin(root, "/workspace/../../../etc/shadow"); err == nil {
		t.Fatalf("expected traversal error for /workspace/../../../etc/shadow")
	}
}

func TestSafeJoinNoSymlinkBlocksContainerEscapes(t *testing.T) {
	base := t.TempDir()
	ws := filepath.Join(base, "ws")
	outside := filepath.Join(base, "outside")
	if err := os.MkdirAll(filepath.Join(ws, "outputs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	secretFile := filepath.Join(outside, "secret.txt")
	if err := os.WriteFile(secretFile, []byte("top-secret"), 0o600); err != nil {
		t.Fatal(err)
	}

	// 1) Direct file symlink escaping outside workspace
	fileLink := filepath.Join(ws, "outputs", "leak.txt")
	if err := os.Symlink(secretFile, fileLink); err != nil {
		t.Fatal(err)
	}
	if _, err := safeJoinNoSymlink(ws, "outputs/leak.txt"); err == nil {
		t.Fatalf("expected symlink escape error for direct file symlink")
	}

	// 2) Directory symlink escaping outside workspace (target child doesn't exist yet)
	dirLink := filepath.Join(ws, "outputs", "escape_dir")
	if err := os.Symlink(outside, dirLink); err != nil {
		t.Fatal(err)
	}
	if _, err := safeJoinNoSymlink(ws, "outputs/escape_dir/new_pwn.txt"); err == nil {
		t.Fatalf("expected symlink escape error for ancestor directory symlink")
	}

	// 3) Normal nested path inside workspace succeeds
	okPath, err := safeJoinNoSymlink(ws, "outputs/nested/report.csv")
	if err != nil {
		t.Fatalf("expected valid path inside workspace, got err: %v", err)
	}
	if !strings.HasSuffix(okPath, filepath.Join("outputs", "nested", "report.csv")) {
		t.Fatalf("unexpected okPath: %q", okPath)
	}
}

type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 0
	}
	return len(p), nil
}

func TestDockerSandboxFileOpsCapsAndConcurrency(t *testing.T) {
	sb := &DockerSandbox{
		workspaceRoot: t.TempDir(),
		lastActiveAt:  make(map[string]time.Time),
	}
	ctx := context.Background()
	sessID := "sess-unit-01"

	// Upload + Download round-trip
	if err := sb.UploadFile(ctx, sessID, "outputs/summary.md", strings.NewReader("# CorpDock\nOK")); err != nil {
		t.Fatalf("UploadFile failed: %v", err)
	}
	rc, err := sb.DownloadFile(ctx, sessID, "outputs/summary.md")
	if err != nil {
		t.Fatalf("DownloadFile failed: %v", err)
	}
	raw, _ := io.ReadAll(rc)
	_ = rc.Close()
	if string(raw) != "# CorpDock\nOK" {
		t.Fatalf("downloaded = %q", string(raw))
	}

	// Plant a hidden file and a symlink inside outputs; ListOutputs must exclude both
	outDir := filepath.Join(sb.WorkspaceDir(sessID), "outputs")
	_ = os.WriteFile(filepath.Join(outDir, ".hidden"), []byte("x"), 0o600)
	_ = os.Symlink("/etc/hosts", filepath.Join(outDir, "hosts.lnk"))
	outs, err := sb.ListOutputs(ctx, sessID)
	if err != nil {
		t.Fatalf("ListOutputs failed: %v", err)
	}
	if len(outs) != 1 || outs[0] != "summary.md" {
		t.Fatalf("ListOutputs = %v, want [summary.md]", outs)
	}

	// Downloading planted symlink must fail
	if _, err := sb.DownloadFile(ctx, sessID, "outputs/hosts.lnk"); err == nil {
		t.Fatalf("expected symlink read violation")
	}

	// Oversized upload (>50 MiB) must be rejected and partial file removed
	err = sb.UploadFile(ctx, sessID, "uploads/too-big.bin", io.LimitReader(zeroReader{}, maxSandboxUploadBytes+1024))
	if err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("expected oversized upload error, got: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(sb.WorkspaceDir(sessID), "uploads", "too-big.bin")); !os.IsNotExist(statErr) {
		t.Fatalf("expected rejected oversized upload to be removed, statErr=%v", statErr)
	}

	// Concurrent touchByContainerName stays strictly bounded under maxTrackedSandboxes
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 400; i++ {
				sb.touchByContainerName("corpdock-sb-w" + string(rune('a'+worker)) + "-" + strings.Repeat("x", (i%5)+1) + "-" + time.Now().Format("150405.000000000"))
			}
		}(g)
	}
	wg.Wait()
	sb.mu.Lock()
	tracked := len(sb.lastActiveAt)
	sb.mu.Unlock()
	if tracked > maxTrackedSandboxes {
		t.Fatalf("lastActiveAt grew to %d, exceeding cap %d", tracked, maxTrackedSandboxes)
	}
}
