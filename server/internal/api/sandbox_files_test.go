package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

type mockInspectableSandbox struct {
	files     map[string][]byte
	cleaned   bool
	lastClean string
}

func (m *mockInspectableSandbox) Name() string { return "mock-sandbox" }
func (m *mockInspectableSandbox) Create(ctx context.Context, sessionID, image string) (string, error) {
	return "rt-" + sessionID, nil
}
func (m *mockInspectableSandbox) Exec(ctx context.Context, runtimeID string, cmd []string) (core.ExecResult, error) {
	return core.ExecResult{}, nil
}
func (m *mockInspectableSandbox) UploadFile(ctx context.Context, runtimeID, remotePath string, content io.Reader) error {
	b, _ := io.ReadAll(content)
	m.files[remotePath] = b
	return nil
}
func (m *mockInspectableSandbox) DownloadFile(ctx context.Context, runtimeID, remotePath string) (io.ReadCloser, error) {
	b, ok := m.files[remotePath]
	if !ok {
		return nil, os.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}
func (m *mockInspectableSandbox) ListOutputs(ctx context.Context, runtimeID string) ([]string, error) {
	return nil, nil
}
func (m *mockInspectableSandbox) Destroy(ctx context.Context, runtimeID string) error { return nil }
func (m *mockInspectableSandbox) ListWorkspaceFiles(ctx context.Context, sessionID string) ([]drivers.SandboxWorkspaceFile, int, int64, error) {
	out := make([]drivers.SandboxWorkspaceFile, 0, len(m.files))
	var total int64
	for p, b := range m.files {
		grp := "workspace"
		if strings.HasPrefix(p, "uploads/") {
			grp = "uploads"
		} else if strings.HasPrefix(p, "outputs/") {
			grp = "outputs"
		}
		out = append(out, drivers.SandboxWorkspaceFile{
			Path:       p,
			Name:       p[strings.LastIndex(p, "/")+1:],
			Group:      grp,
			SizeBytes:  int64(len(b)),
			ModifiedAt: time.Now().UTC(),
		})
		total += int64(len(b))
	}
	return out, len(out), total, nil
}
func (m *mockInspectableSandbox) CleanWorkspaceDir(ctx context.Context, sessionID string) (int, int64, error) {
	n := len(m.files)
	var total int64
	for _, b := range m.files {
		total += int64(len(b))
	}
	m.files = map[string][]byte{}
	m.cleaned = true
	m.lastClean = sessionID
	return n, total, nil
}

func TestSandboxFilesHandlersLifecycle(t *testing.T) {
	sb := &mockInspectableSandbox{
		files: map[string][]byte{
			"uploads/sales.csv": []byte("col1,col2\n1,2\n"),
			"outputs/report.md": []byte("# Q4 Report\nOK"),
		},
	}
	srv := &Server{
		registry: &core.Registry{Sandbox: sb},
	}

	adminCtx := func(req *http.Request) *http.Request {
		return req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
			UserID: "user-admin",
			Role:   "super_admin",
		}))
	}

	// 1. List files
	req := adminCtx(httptest.NewRequest(http.MethodGet, "/api/v1/sessions/sess-1/sandbox/files", nil))
	req.SetPathValue("id", "sess-1")
	rec := httptest.NewRecorder()
	srv.handleListSessionSandboxFiles(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("list status=%d body=%s", rec.Code, rec.Body.String())
	}
	var listRes struct {
		TotalCount int                            `json:"total_count"`
		TotalBytes int64                          `json:"total_bytes"`
		Files      []drivers.SandboxWorkspaceFile `json:"files"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if listRes.TotalCount != 2 || listRes.TotalBytes <= 0 {
		t.Fatalf("unexpected list result: %+v", listRes)
	}

	// 2. Reject path traversal on download
	badReq := adminCtx(httptest.NewRequest(http.MethodGet, "/api/v1/sessions/sess-1/sandbox/download?path=../../etc/passwd", nil))
	badReq.SetPathValue("id", "sess-1")
	badRec := httptest.NewRecorder()
	srv.handleDownloadSessionSandboxFile(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for traversal, got %d", badRec.Code)
	}

	// 3. Valid download with CSP sandbox & attachment headers
	dlReq := adminCtx(httptest.NewRequest(http.MethodGet, "/api/v1/sessions/sess-1/sandbox/download?path=outputs/report.md", nil))
	dlReq.SetPathValue("id", "sess-1")
	dlRec := httptest.NewRecorder()
	srv.handleDownloadSessionSandboxFile(dlRec, dlReq)
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download status=%d body=%s", dlRec.Code, dlRec.Body.String())
	}
	if dlRec.Header().Get("Content-Security-Policy") != "sandbox" {
		t.Fatalf("missing CSP sandbox header")
	}
	if !strings.Contains(dlRec.Body.String(), "# Q4 Report") {
		t.Fatalf("unexpected download body: %q", dlRec.Body.String())
	}

	// 4. Clean workspace
	cleanReq := adminCtx(httptest.NewRequest(http.MethodDelete, "/api/v1/sessions/sess-1/sandbox/files", nil))
	cleanReq.SetPathValue("id", "sess-1")
	cleanRec := httptest.NewRecorder()
	srv.handleCleanSessionSandboxFiles(cleanRec, cleanReq)
	if cleanRec.Code != http.StatusOK || !sb.cleaned || sb.lastClean != "sess-1" {
		t.Fatalf("clean failed: code=%d cleaned=%v body=%s", cleanRec.Code, sb.cleaned, cleanRec.Body.String())
	}
}

// Sandbox outputs can be larger than the upload limit. A successful download
// must include the entire output and must preserve its exact listed path.
func TestSandboxDownloadLargeOutputAndFilename(t *testing.T) {
	content := make([]byte, (50<<20)+4)
	copy(content[len(content)-4:], "tail")
	sb := &mockInspectableSandbox{files: map[string][]byte{
		"outputs/large.zip":      content,
		"outputs/report..1.txt ": []byte("versioned output"),
	}}
	srv := &Server{registry: &core.Registry{Sandbox: sb}}
	for _, path := range []string{"outputs/large.zip", "outputs/report..1.txt "} {
		t.Run(path, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/v1/sessions/sess-1/sandbox/download?path="+url.QueryEscape(path), nil)
			req.SetPathValue("id", "sess-1")
			req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
				UserID: "user-admin", Role: "super_admin",
			}))
			rec := httptest.NewRecorder()
			srv.handleDownloadSessionSandboxFile(rec, req)
			if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), sb.files[path]) {
				t.Fatalf("download status=%d, bytes=%d, want %d", rec.Code, rec.Body.Len(), len(sb.files[path]))
			}
		})
	}
}

type failingSandboxDownload struct {
	*mockInspectableSandbox
}

func (failingSandboxDownload) DownloadFile(context.Context, string, string) (io.ReadCloser, error) {
	return io.NopCloser(io.MultiReader(strings.NewReader("partial"), iotest.ErrReader(io.ErrUnexpectedEOF))), nil
}

func TestSandboxDownloadAbortsBrokenTransfer(t *testing.T) {
	sb := failingSandboxDownload{mockInspectableSandbox: &mockInspectableSandbox{}}
	srv := &Server{registry: &core.Registry{Sandbox: sb}}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/sessions/sess-1/sandbox/download?path=outputs/report.zip", nil)
	req.SetPathValue("id", "sess-1")
	req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-admin", Role: "super_admin",
	}))
	defer func() {
		if got := recover(); got != http.ErrAbortHandler {
			t.Fatalf("expected aborted transfer, got %v", got)
		}
	}()
	srv.handleDownloadSessionSandboxFile(httptest.NewRecorder(), req)
}

func TestCleanSandboxRefusesRunningSession(t *testing.T) {
	sb := &mockInspectableSandbox{files: map[string][]byte{"outputs/report.txt": []byte("running output")}}
	hub := drivers.NewRunHub()
	events := make(chan core.AgentEvent)
	defer close(events)
	hub.Start("sess-running", func() {}, events)
	srv := &Server{registry: &core.Registry{Sandbox: sb}, runHub: hub}
	req := httptest.NewRequest(http.MethodDelete, "/api/v1/sessions/sess-running/sandbox/files", nil)
	req.SetPathValue("id", "sess-running")
	req = req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, RequestPrincipal{
		UserID: "user-admin", Role: "super_admin",
	}))
	rec := httptest.NewRecorder()
	srv.handleCleanSessionSandboxFiles(rec, req)
	if rec.Code != http.StatusConflict || sb.cleaned {
		t.Fatalf("running session was cleared: status=%d cleaned=%t", rec.Code, sb.cleaned)
	}
}
