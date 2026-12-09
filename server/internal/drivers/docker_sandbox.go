package drivers

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/client"
	"github.com/docker/docker/pkg/stdcopy"
)

// DockerSandbox implements core.SandboxRuntime using the official Docker Go SDK.
// Architecture: "Brain Outside Sandbox" — zero credentials inside containers, persistent /workspace volume per session.
type DockerSandbox struct {
	cli           *client.Client
	workspaceRoot string
	defaultImage  string
	cpuCores      float64
	memoryMB      int64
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
	}, nil
}

func (d *DockerSandbox) Name() string { return "docker (Docker SDK)" }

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

	var stdout, stderr bytes.Buffer
	if _, err := stdcopy.StdCopy(&stdout, &stderr, attach.Reader); err != nil {
		return core.ExecResult{}, fmt.Errorf("read exec stream: %w", err)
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

// UploadFile writes a file directly into the session's persistent workspace safely (prevents path traversal).
func (d *DockerSandbox) UploadFile(ctx context.Context, sessionID string, remotePath string, content io.Reader) error {
	ws, err := d.ensureWorkspace(sessionID)
	if err != nil {
		return err
	}
	target, err := safeJoin(ws, remotePath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o777); err != nil {
		return err
	}
	f, err := os.Create(target)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(f, content)
	return err
}

func (d *DockerSandbox) DownloadFile(ctx context.Context, sessionID string, remotePath string) (io.ReadCloser, error) {
	ws := d.WorkspaceDir(sessionID)
	target, err := safeJoin(ws, remotePath)
	if err != nil {
		return nil, err
	}
	return os.Open(target)
}

func (d *DockerSandbox) ListOutputs(ctx context.Context, sessionID string) ([]string, error) {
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
		if !e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			files = append(files, e.Name())
		}
	}
	return files, nil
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
	clean := filepath.Clean(filepath.Join(root, rel))
	if !strings.HasPrefix(clean, filepath.Clean(root)) {
		return "", fmt.Errorf("invalid path outside workspace: %s", rel)
	}
	return clean, nil
}
