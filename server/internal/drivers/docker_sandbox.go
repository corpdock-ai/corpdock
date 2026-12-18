package drivers

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/client"
	"github.com/docker/docker/pkg/stdcopy"
)

// DockerSandbox implements core.SandboxRuntime using the official Docker Go SDK.
// Hardened with:
// - "Brain Outside Sandbox" (NetworkMode=none, CapDrop=ALL, no-new-privileges, PidsLimit=128)
// - Symlink-escape prevention on workspace read/write (no docker cp root extraction)
// - IdleSweeper (reclaims idle containers to protect small 2C4G servers while preserving workspace files)
// - OrphanReaper (cleans stale managed containers on server boot or manual sweep)
type DockerSandbox struct {
	cli           *client.Client
	workspaceRoot string
	defaultImage  string
	cpuCores      float64
	memoryMB      int64

	mu           sync.Mutex
	lastActiveAt map[string]time.Time // containerName -> last activity timestamp
}

func NewDockerSandbox(workspaceRoot, defaultImage string) (*DockerSandbox, error) {
	if err := os.MkdirAll(workspaceRoot, 0o755); err != nil {
		return nil, fmt.Errorf("create workspace root: %w", err)
	}
	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		return nil, fmt.Errorf("init docker client: %w", err)
	}
	return &DockerSandbox{
		cli:           cli,
		workspaceRoot: workspaceRoot,
		defaultImage:  defaultImage,
		cpuCores:      0.5,
		memoryMB:      512,
		lastActiveAt:  make(map[string]time.Time),
	}, nil
}

// Default safety caps for sandbox execution output and host-side workspace uploads.
const (
	maxSandboxOutputBytes = 2 << 20  // 2 MiB per stream (stdout/stderr) to prevent OOM in corpdock-server
	maxSandboxUploadBytes = 50 << 20 // 50 MiB per UploadFile call
	maxTrackedSandboxes   = 2048
)

// limitedBuffer caps buffered bytes while continuing to accept writes so stdcopy.StdCopy
// can drain multiplexed container streams without blocking or deadlocking the sandbox process.
type limitedBuffer struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func newLimitedBuffer(limit int) *limitedBuffer {
	if limit <= 0 {
		limit = maxSandboxOutputBytes
	}
	return &limitedBuffer{limit: limit}
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	rem := l.limit - l.buf.Len()
	if rem > 0 {
		if len(p) <= rem {
			_, _ = l.buf.Write(p)
		} else {
			_, _ = l.buf.Write(p[:rem])
			l.truncated = true
		}
	} else {
		l.truncated = true
	}
	return len(p), nil
}

func (l *limitedBuffer) String() string {
	if !l.truncated {
		return l.buf.String()
	}
	return fmt.Sprintf("%s\n... [output truncated at %d bytes]", l.buf.String(), l.limit)
}

func (d *DockerSandbox) Name() string { return "docker (Docker SDK + IdleSweeper)" }

func (d *DockerSandbox) touch(sessionID string) {
	d.touchByContainerName(d.containerName(sessionID))
}

func (d *DockerSandbox) touchByContainerName(cname string) {
	cname = strings.TrimPrefix(cname, "/")
	now := time.Now()
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.lastActiveAt) >= maxTrackedSandboxes {
		cutoff := now.Add(-1 * time.Hour)
		for k, ts := range d.lastActiveAt {
			if ts.Before(cutoff) {
				delete(d.lastActiveAt, k)
			}
		}
		// Hard cap eviction if still above limit (e.g. burst of distinct sessions within 1h)
		if len(d.lastActiveAt) >= maxTrackedSandboxes {
			var oldestKey string
			var oldestTime time.Time
			for k, ts := range d.lastActiveAt {
				if oldestKey == "" || ts.Before(oldestTime) {
					oldestKey = k
					oldestTime = ts
				}
			}
			if oldestKey != "" {
				delete(d.lastActiveAt, oldestKey)
			}
		}
	}
	d.lastActiveAt[cname] = now
}

func (d *DockerSandbox) WorkspaceDir(sessionID string) string {
	clean := sanitizeID(sessionID)
	return filepath.Join(d.workspaceRoot, clean)
}

func (d *DockerSandbox) ensureWorkspace(sessionID string) (string, error) {
	ws := d.WorkspaceDir(sessionID)
	for _, sub := range []string{"", "uploads", "outputs", "knowledge"} {
		p := filepath.Join(ws, sub)
		if err := os.MkdirAll(p, 0o777); err != nil {
			return "", err
		}
		_ = os.Chmod(p, 0o777)
	}
	return ws, nil
}

func (d *DockerSandbox) containerName(sessionID string) string {
	return "corpdock-sb-" + sanitizeID(sessionID)
}

func (d *DockerSandbox) Create(ctx context.Context, sessionID string, image string) (string, error) {
	if image == "" {
		image = d.defaultImage
	}
	ws, err := d.ensureWorkspace(sessionID)
	if err != nil {
		return "", err
	}

	cname := d.containerName(sessionID)
	d.touch(sessionID)

	// Reuse existing container if already created for this session
	if info, err := d.cli.ContainerInspect(ctx, cname); err == nil {
		if !info.State.Running {
			if err := d.cli.ContainerStart(ctx, info.ID, container.StartOptions{}); err != nil {
				return "", fmt.Errorf("restart sandbox container: %w", err)
			}
		}
		return info.ID, nil
	}

	pidsLimit := int64(128)
	hostCfg := &container.HostConfig{
		NetworkMode: "none", // Zero outbound network by default ("Brain Outside Sandbox")
		Mounts: []mount.Mount{
			{
				Type:   mount.TypeBind,
				Source: ws,
				Target: "/workspace",
			},
		},
		CapDrop:     []string{"ALL"},
		SecurityOpt: []string{"no-new-privileges:true"},
		Resources: container.Resources{
			NanoCPUs:  int64(d.cpuCores * 1e9),
			Memory:    d.memoryMB * 1024 * 1024,
			PidsLimit: &pidsLimit,
		},
	}

	resp, err := d.cli.ContainerCreate(ctx, &container.Config{
		Image:      image,
		WorkingDir: "/workspace",
		Cmd:        []string{"sleep", "infinity"},
		Labels: map[string]string{
			"corpdock.managed":    "true",
			"corpdock.session_id": sessionID,
		},
	}, hostCfg, nil, nil, cname)
	if err != nil {
		return "", fmt.Errorf("create sandbox container (image=%s): %w", image, err)
	}
	if err := d.cli.ContainerStart(ctx, resp.ID, container.StartOptions{}); err != nil {
		return "", fmt.Errorf("start sandbox container: %w", err)
	}
	return resp.ID, nil
}

func (d *DockerSandbox) Exec(ctx context.Context, runtimeID string, cmd []string) (core.ExecResult, error) {
	if info, err := d.cli.ContainerInspect(ctx, runtimeID); err == nil {
		d.touchByContainerName(info.Name)
	}
	execCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()

	execResp, err := d.cli.ContainerExecCreate(execCtx, runtimeID, container.ExecOptions{
		Cmd:          cmd,
		WorkingDir:   "/workspace",
		AttachStdout: true,
		AttachStderr: true,
	})
	if err != nil {
		return core.ExecResult{}, fmt.Errorf("exec create: %w", err)
	}

	attach, err := d.cli.ContainerExecAttach(execCtx, execResp.ID, container.ExecAttachOptions{})
	if err != nil {
		return core.ExecResult{}, fmt.Errorf("exec attach: %w", err)
	}
	defer attach.Close()

	// Unblock stdcopy.StdCopy immediately if execCtx times out or is canceled so no goroutine leaks,
	// AND terminate the timed-out process inside the container so runaway jobs do not leak CPU/RAM.
	copyDone := make(chan struct{})
	go func() {
		select {
		case <-execCtx.Done():
			attach.Close()
			d.killExecProcess(runtimeID, execResp.ID)
		case <-copyDone:
		}
	}()

	stdout := newLimitedBuffer(maxSandboxOutputBytes)
	stderr := newLimitedBuffer(maxSandboxOutputBytes)
	_, copyErr := stdcopy.StdCopy(stdout, stderr, attach.Reader)
	close(copyDone)
	if copyErr != nil {
		if execCtx.Err() != nil {
			d.killExecProcess(runtimeID, execResp.ID)
			return core.ExecResult{
				ExitCode: -1,
				Stdout:   stdout.String(),
				Stderr:   stderr.String(),
			}, fmt.Errorf("exec timed out or canceled: %w", execCtx.Err())
		}
		return core.ExecResult{}, fmt.Errorf("read exec stream: %w", copyErr)
	}

	inspect, err := d.cli.ContainerExecInspect(execCtx, execResp.ID)
	if err != nil {
		return core.ExecResult{}, fmt.Errorf("exec inspect: %w", err)
	}

	return core.ExecResult{
		ExitCode: inspect.ExitCode,
		Stdout:   stdout.String(),
		Stderr:   stderr.String(),
	}, nil
}

// buildSandboxKillCmd constructs a POSIX shell command that terminates the target process and its
// process group inside the container (TERM first, then KILL), avoiding PID 1 (container init).
func buildSandboxKillCmd(pid int) []string {
	if pid <= 1 {
		return nil
	}
	script := fmt.Sprintf(
		"kill -TERM -%d %d 2>/dev/null || kill -TERM %d 2>/dev/null || true; sleep 0.2; kill -KILL -%d %d 2>/dev/null || kill -KILL %d 2>/dev/null || true",
		pid, pid, pid, pid, pid, pid,
	)
	return []string{"sh", "-c", script}
}

// killExecProcess inspects a timed-out/canceled exec instance and terminates its running process
// inside the sandbox container using a fresh short-lived context.
func (d *DockerSandbox) killExecProcess(runtimeID, execID string) {
	if d == nil || d.cli == nil || runtimeID == "" || execID == "" {
		return
	}
	killCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	insp, err := d.cli.ContainerExecInspect(killCtx, execID)
	if err != nil || !insp.Running || insp.Pid <= 1 {
		return
	}
	killCmd := buildSandboxKillCmd(insp.Pid)
	if len(killCmd) == 0 {
		return
	}
	kResp, err := d.cli.ContainerExecCreate(killCtx, runtimeID, container.ExecOptions{
		Cmd: killCmd,
	})
	if err != nil {
		return
	}
	_ = d.cli.ContainerExecStart(killCtx, kResp.ID, container.ExecStartOptions{})
}

// SweepIdle removes managed sandbox containers that have been idle longer than maxIdle
// (or any stopped/exited orphan containers), reclaiming host RAM while keeping /workspace files intact.
func (d *DockerSandbox) SweepIdle(ctx context.Context, maxIdle time.Duration, onReaped func(containerID, sessionID string)) (int, error) {
	f := filters.NewArgs(filters.Arg("label", "corpdock.managed=true"))
	list, err := d.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		return 0, err
	}
	now := time.Now()
	reaped := 0
	for _, c := range list {
		cname := ""
		if len(c.Names) > 0 {
			cname = strings.TrimPrefix(c.Names[0], "/")
		}
		sessID := c.Labels["corpdock.session_id"]

		d.mu.Lock()
		last, seen := d.lastActiveAt[cname]
		d.mu.Unlock()
		if !seen {
			last = time.Unix(c.Created, 0)
		}

		isStopped := c.State != "running"
		isIdle := maxIdle <= 0 || now.Sub(last) >= maxIdle
		if isStopped || isIdle {
			if err := d.cli.ContainerRemove(ctx, c.ID, container.RemoveOptions{Force: true}); err == nil {
				reaped++
				d.mu.Lock()
				delete(d.lastActiveAt, cname)
				d.mu.Unlock()
				if onReaped != nil {
					onReaped(c.ID, sessID)
				}
			}
		}
	}
	return reaped, nil
}

// StartIdleSweeper launches a background goroutine that reaps orphans on startup and periodically cleans idle sandboxes.
func (d *DockerSandbox) StartIdleSweeper(ctx context.Context, interval, maxIdle time.Duration, onReaped func(containerID, sessionID string)) {
	if interval <= 0 {
		interval = 2 * time.Minute
	}
	if maxIdle <= 0 {
		maxIdle = 15 * time.Minute
	}
	go func() {
		// Reap stale containers left over from previous server runs immediately on startup
		if n, err := d.SweepIdle(ctx, maxIdle, onReaped); err == nil && n > 0 {
			log.Printf("[Sandbox IdleSweeper] startup orphan sweep reclaimed %d idle/stale sandbox containers", n)
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if n, err := d.SweepIdle(ctx, maxIdle, onReaped); err == nil && n > 0 {
					log.Printf("[Sandbox IdleSweeper] reclaimed %d idle sandbox containers (>%v idle)", n, maxIdle)
				}
			}
		}
	}()
}

// UploadFile writes a file into the session's workspace while guarding against path traversal and symlink escapes.
func (d *DockerSandbox) UploadFile(ctx context.Context, sessionID string, remotePath string, content io.Reader) error {
	d.touch(sessionID)
	ws, err := d.ensureWorkspace(sessionID)
	if err != nil {
		return err
	}
	target, err := safeJoinNoSymlink(ws, remotePath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o777); err != nil {
		return err
	}
	// Re-verify after MkdirAll that final target itself is not an attacker-planted symlink
	if fi, err := os.Lstat(target); err == nil && fi.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("security violation: refusing to write through symlink %s", remotePath)
	}
	f, err := os.Create(target)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(content, maxSandboxUploadBytes+1))
	closeErr := f.Close()
	if err != nil {
		_ = os.Remove(target)
		return err
	}
	if n > maxSandboxUploadBytes {
		_ = os.Remove(target)
		return fmt.Errorf("sandbox upload exceeds %d MiB limit", maxSandboxUploadBytes>>20)
	}
	return closeErr
}

func (d *DockerSandbox) DownloadFile(ctx context.Context, sessionID string, remotePath string) (io.ReadCloser, error) {
	d.touch(sessionID)
	ws := d.WorkspaceDir(sessionID)
	target, err := safeJoinNoSymlink(ws, remotePath)
	if err != nil {
		return nil, err
	}
	if fi, err := os.Lstat(target); err == nil && fi.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("security violation: refusing to read symlink %s", remotePath)
	}
	return os.Open(target)
}

func (d *DockerSandbox) ListOutputs(ctx context.Context, sessionID string) ([]string, error) {
	d.touch(sessionID)
	outDir := filepath.Join(d.WorkspaceDir(sessionID), "outputs")
	entries, err := os.ReadDir(outDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []string{}, nil
		}
		return nil, err
	}
	var files []string
	for _, e := range entries {
		if !e.IsDir() && !strings.HasPrefix(e.Name(), ".") && e.Type()&os.ModeSymlink == 0 {
			files = append(files, e.Name())
		}
	}
	return files, nil
}

// SandboxWorkspaceFile describes a single file inside a session's isolated sandbox workspace.
type SandboxWorkspaceFile struct {
	Path       string    `json:"path"`
	Name       string    `json:"name"`
	Group      string    `json:"group"` // uploads | outputs | workspace
	SizeBytes  int64     `json:"size_bytes"`
	ModifiedAt time.Time `json:"modified_at"`
}

const maxWorkspaceListFiles = 200

// ListWorkspaceFiles safely enumerates regular files inside a session's workspace (depth <= 3, skipping symlinks/dotfiles).
func (d *DockerSandbox) ListWorkspaceFiles(ctx context.Context, sessionID string) ([]SandboxWorkspaceFile, int64, error) {
	ws := d.WorkspaceDir(sessionID)
	if _, err := os.Stat(ws); err != nil {
		if os.IsNotExist(err) {
			return []SandboxWorkspaceFile{}, 0, nil
		}
		return nil, 0, err
	}

	files := make([]SandboxWorkspaceFile, 0, 16)
	var totalBytes int64
	_ = filepath.WalkDir(ws, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if ctx != nil && ctx.Err() != nil {
			return ctx.Err()
		}
		if path == ws {
			return nil
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(ws, path)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		depth := strings.Count(rel, "/")
		if entry.IsDir() {
			if depth >= 3 {
				return filepath.SkipDir
			}
			return nil
		}
		if depth > 3 {
			return nil
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			return nil
		}
		group := "workspace"
		if strings.HasPrefix(rel, "uploads/") {
			group = "uploads"
		} else if strings.HasPrefix(rel, "outputs/") {
			group = "outputs"
		}
		totalBytes += info.Size()
		if len(files) < maxWorkspaceListFiles {
			files = append(files, SandboxWorkspaceFile{
				Path:       rel,
				Name:       name,
				Group:      group,
				SizeBytes:  info.Size(),
				ModifiedAt: info.ModTime().UTC(),
			})
		}
		return nil
	})

	sort.Slice(files, func(i, j int) bool {
		if !files[i].ModifiedAt.Equal(files[j].ModifiedAt) {
			return files[i].ModifiedAt.After(files[j].ModifiedAt)
		}
		return files[i].Path < files[j].Path
	})
	return files, totalBytes, nil
}

// CleanWorkspaceDir removes all temporary/uploaded/output files inside a session's workspace directory safely.
func (d *DockerSandbox) CleanWorkspaceDir(ctx context.Context, sessionID string) (int, int64, error) {
	ws := d.WorkspaceDir(sessionID)
	cleanRoot := filepath.Clean(d.workspaceRoot)
	cleanWS := filepath.Clean(ws)
	if cleanWS == cleanRoot || !strings.HasPrefix(cleanWS, cleanRoot+string(filepath.Separator)) {
		return 0, 0, fmt.Errorf("refusing to clean unsafe workspace path")
	}
	if _, err := os.Stat(cleanWS); err != nil {
		if os.IsNotExist(err) {
			return 0, 0, nil
		}
		return 0, 0, err
	}
	files, totalBytes, _ := d.ListWorkspaceFiles(ctx, sessionID)
	if err := os.RemoveAll(cleanWS); err != nil {
		return 0, 0, err
	}
	return len(files), totalBytes, nil
}

func (d *DockerSandbox) Destroy(ctx context.Context, runtimeID string) error {
	return d.cli.ContainerRemove(ctx, runtimeID, container.RemoveOptions{Force: true})
}

func (d *DockerSandbox) Ping(ctx context.Context) error {
	_, err := d.cli.Ping(ctx)
	return err
}

func sanitizeID(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "default"
	}
	out := b.String()
	if len(out) > 48 {
		return out[:48]
	}
	return out
}

func safeJoin(root, rel string) (string, error) {
	rel = strings.TrimPrefix(rel, "/workspace/")
	rel = strings.TrimPrefix(rel, "/")
	cleanRoot := filepath.Clean(root)
	clean := filepath.Clean(filepath.Join(cleanRoot, rel))
	if clean != cleanRoot && !strings.HasPrefix(clean, cleanRoot+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid path outside workspace: %s", rel)
	}
	return clean, nil
}

// safeJoinNoSymlink resolves existing parent directories via EvalSymlinks to block container-created symlink escapes.
func safeJoinNoSymlink(root, rel string) (string, error) {
	target, err := safeJoin(root, rel)
	if err != nil {
		return "", err
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		realRoot = filepath.Clean(root)
	}
	// Walk upward to the deepest existing ancestor and ensure its resolved path stays inside realRoot
	cur := target
	for {
		if resolved, err := filepath.EvalSymlinks(cur); err == nil {
			if resolved != realRoot && !strings.HasPrefix(resolved, realRoot+string(filepath.Separator)) {
				return "", fmt.Errorf("symlink escape blocked: %s -> %s", rel, resolved)
			}
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return target, nil
}
