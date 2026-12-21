package drivers

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/iotest"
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

func TestDockerSandboxListAndCleanWorkspaceFiles(t *testing.T) {
	sb := &DockerSandbox{
		workspaceRoot: t.TempDir(),
		lastActiveAt:  make(map[string]time.Time),
	}
	ctx := context.Background()
	sessID := "sess-list-clean"

	// Non-existent workspace returns empty cleanly
	files, count, bytes, err := sb.ListWorkspaceFiles(ctx, sessID)
	if err != nil || len(files) != 0 || count != 0 || bytes != 0 {
		t.Fatalf("empty ListWorkspaceFiles = (%v, %d, %v)", files, bytes, err)
	}

	ws := sb.WorkspaceDir(sessID)
	_ = os.MkdirAll(filepath.Join(ws, "uploads"), 0o755)
	_ = os.MkdirAll(filepath.Join(ws, "outputs"), 0o755)
	_ = os.MkdirAll(filepath.Join(ws, ".hidden"), 0o755)
	_ = os.WriteFile(filepath.Join(ws, "uploads", "input.csv"), []byte("a,b\n1,2\n"), 0o644)
	_ = os.WriteFile(filepath.Join(ws, "outputs", "chart.png"), []byte("pngbytes"), 0o644)
	_ = os.WriteFile(filepath.Join(ws, "scratch.py"), []byte("print(1)\n"), 0o644)
	_ = os.WriteFile(filepath.Join(ws, ".hidden", "secret.txt"), []byte("skip-me"), 0o644)
	_ = os.Symlink("/etc/hosts", filepath.Join(ws, "outputs", "symlink.txt"))

	files, count, bytes, err = sb.ListWorkspaceFiles(ctx, sessID)
	if err != nil {
		t.Fatalf("ListWorkspaceFiles err: %v", err)
	}
	if len(files) != 3 || count != 3 {
		t.Fatalf("expected 3 regular non-hidden files, got %d: %+v", len(files), files)
	}
	if bytes != int64(len("a,b\n1,2\n")+len("pngbytes")+len("print(1)\n")) {
		t.Fatalf("unexpected total bytes: %d", bytes)
	}
	groups := map[string]bool{}
	for _, f := range files {
		groups[f.Group] = true
	}
	if !groups["uploads"] || !groups["outputs"] || !groups["workspace"] {
		t.Fatalf("expected all 3 groups, got %v", groups)
	}

	removed, freed, err := sb.CleanWorkspaceDir(ctx, sessID)
	if err != nil || removed != 4 || freed != bytes+int64(len("skip-me")) {
		t.Fatalf("CleanWorkspaceDir = (%d, %d, %v), want (4, %d, nil)", removed, freed, err, bytes+int64(len("skip-me")))
	}
	after, afterCount, afterBytes, err := sb.ListWorkspaceFiles(ctx, sessID)
	if err != nil || len(after) != 0 || afterCount != 0 || afterBytes != 0 {
		t.Fatalf("post-clean ListWorkspaceFiles = (%v, %d, %v)", after, afterBytes, err)
	}
}

func TestSandboxSessionPathsDoNotAlias(t *testing.T) {
	ctx := context.Background()
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	session := "sess-private"
	if err := sb.UploadFile(ctx, session, "outputs/secret.txt", strings.NewReader("private fixture")); err != nil {
		t.Fatal(err)
	}
	for _, alias := range []string{session + ".", strings.ToUpper(session), "/" + session} {
		if sb.WorkspaceDir(alias) == sb.WorkspaceDir(session) || sb.containerName(alias) == sb.containerName(session) {
			t.Fatalf("distinct session %q aliases %q", alias, session)
		}
		if rc, err := sb.DownloadFile(ctx, alias, "outputs/secret.txt"); err == nil {
			rc.Close()
			t.Fatalf("session %q accessed another workspace", alias)
		}
		if _, _, err := sb.CleanWorkspaceDir(ctx, alias); err != nil {
			t.Fatal(err)
		}
	}
	rc, err := sb.DownloadFile(ctx, session, "outputs/secret.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer rc.Close()
	raw, err := io.ReadAll(rc)
	if err != nil || string(raw) != "private fixture" {
		t.Fatalf("original workspace changed: %s %v", raw, err)
	}
	long := strings.Repeat("a", 48)
	if sb.WorkspaceDir(long+"1") == sb.WorkspaceDir(long+"2") {
		t.Fatal("long session IDs alias after truncation")
	}
}

func TestSandboxFailedOverwriteKeepsExistingFile(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	ctx := context.Background()
	sessionID := "sess-overwrite"
	const name = "uploads/report.txt"
	for _, tc := range []struct {
		name    string
		content io.Reader
	}{
		{"oversized", io.LimitReader(zeroReader{}, maxSandboxUploadBytes+1)},
		{"read error", io.MultiReader(strings.NewReader("partial replacement"), iotest.ErrReader(io.ErrUnexpectedEOF))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := sb.UploadFile(ctx, sessionID, name, strings.NewReader("original")); err != nil {
				t.Fatal(err)
			}
			if err := sb.UploadFile(ctx, sessionID, name, tc.content); err == nil {
				t.Fatal("invalid overwrite unexpectedly succeeded")
			}
			raw, err := os.ReadFile(filepath.Join(sb.WorkspaceDir(sessionID), name))
			if err != nil || string(raw) != "original" {
				t.Fatalf("original file was lost: %q, %v", raw, err)
			}
		})
	}
}

func TestSandboxReservedDirectoryDoesNotFollowExternalSymlink(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	external := filepath.Join(t.TempDir(), "private")
	if err := os.Mkdir(external, 0o700); err != nil {
		t.Fatal(err)
	}
	ws := sb.WorkspaceDir("sess-symlink")
	if err := os.MkdirAll(ws, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(ws, "uploads")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, err := sb.ensureWorkspace("sess-symlink"); err == nil {
		t.Error("workspace setup followed an external symlink")
	}
	info, err := os.Stat(external)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o700 {
		t.Errorf("external directory mode changed to %o", info.Mode().Perm())
	}
}

func TestSandboxDownloadRejectsDirectory(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	if _, err := sb.ensureWorkspace("sess-directory"); err != nil {
		t.Fatal(err)
	}
	rc, err := sb.DownloadFile(context.Background(), "sess-directory", "outputs")
	if err == nil {
		rc.Close()
		t.Fatal("download opened a directory as a regular file")
	}
}

func TestCleanWorkspacePreservesBindMountAndCountsAllFiles(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	sessionID := "sess-clean-mount"
	ws, err := sb.ensureWorkspace(sessionID)
	if err != nil {
		t.Fatal(err)
	}
	rootBefore, err := os.Stat(ws)
	if err != nil {
		t.Fatal(err)
	}
	outputBefore, err := os.Stat(filepath.Join(ws, "outputs"))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxWorkspaceListFiles+5; i++ {
		name := filepath.Join(ws, "outputs", fmt.Sprintf("file-%03d.txt", i))
		if err := os.WriteFile(name, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	deep := filepath.Join(ws, ".hidden", "one", "two", "three", "four")
	if err := os.MkdirAll(deep, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(deep, "data.txt"), []byte("deep"), 0o600); err != nil {
		t.Fatal(err)
	}
	removed, freed, err := sb.CleanWorkspaceDir(context.Background(), sessionID)
	if err != nil || removed != maxWorkspaceListFiles+6 || freed != int64(maxWorkspaceListFiles+9) {
		t.Errorf("cleanup = %d files, %d bytes, %v", removed, freed, err)
	}
	rootAfter, err := os.Stat(ws)
	if err != nil || !os.SameFile(rootBefore, rootAfter) {
		t.Fatal("workspace bind-mount root was replaced or removed")
	}
	outputAfter, err := os.Stat(filepath.Join(ws, "outputs"))
	if err != nil || !os.SameFile(outputBefore, outputAfter) {
		t.Fatal("reserved outputs directory was replaced or removed")
	}
}

func TestListWorkspaceFilesHonorsCanceledContext(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	if _, err := sb.ensureWorkspace("sess-cancel"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, _, err := sb.ListWorkspaceFiles(ctx, "sess-cancel"); err == nil {
		t.Fatal("canceled workspace scan returned success")
	}
}

func TestWorkspaceListingReportsTotalAndKeepsNewestFiles(t *testing.T) {
	sb := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	ws, err := sb.ensureWorkspace("sess-recent")
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now().Add(-time.Hour)
	for i := 0; i < maxWorkspaceListFiles+5; i++ {
		name := filepath.Join(ws, "outputs", fmt.Sprintf("file-%03d.txt", i))
		if err := os.WriteFile(name, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		updated := start.Add(time.Duration(i) * time.Second)
		if err := os.Chtimes(name, updated, updated); err != nil {
			t.Fatal(err)
		}
	}
	files, count, bytes, err := sb.ListWorkspaceFiles(context.Background(), "sess-recent")
	if err != nil || len(files) != maxWorkspaceListFiles || count != maxWorkspaceListFiles+5 ||
		bytes != int64(maxWorkspaceListFiles+5) {
		t.Fatalf("listing: items=%d, total=%d, bytes=%d, err=%v", len(files), count, bytes, err)
	}
	if files[0].Name != "file-204.txt" || files[len(files)-1].Name != "file-005.txt" {
		t.Fatalf("expected newest files, got %s through %s", files[0].Name, files[len(files)-1].Name)
	}
}
