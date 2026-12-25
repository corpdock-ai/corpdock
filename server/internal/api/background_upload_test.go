package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
)

type uploadEmbedder struct{}

func (uploadEmbedder) Name() string    { return "test" }
func (uploadEmbedder) Dimensions() int { return 1024 }
func (uploadEmbedder) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	out := make([][]float32, len(texts))
	for i := range out {
		out[i] = make([]float32, 1024)
		out[i][0] = 1
	}
	return out, nil
}

type uploadFixture struct {
	core.ObjectStore
	data  []byte
	calls atomic.Int32
}

func (f *uploadFixture) Name() string { return "fixture" }
func (f *uploadFixture) Put(ctx context.Context, key string, r io.Reader, size int64, mime string) (core.ObjectMeta, error) {
	var err error
	f.data, err = io.ReadAll(r)
	return core.ObjectMeta{Key: key, Size: size, Provider: "fixture"}, err
}
func (f *uploadFixture) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	return io.NopCloser(bytes.NewReader(f.data)), core.ObjectMeta{}, nil
}
func (f *uploadFixture) ParseToMarkdown(ctx context.Context, name string, r io.Reader) (string, error) {
	if f.calls.Add(1) == 1 {
		return "", errors.New("fixture failure")
	}
	b, err := io.ReadAll(r)
	return string(b), err
}

// Requires a dedicated disposable pgvector database. Workers consume pending rows.
func TestBackgroundUploadRetry(t *testing.T) {
	url := os.Getenv("CORPDOCK_UPLOAD_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires disposable upload test database")
	}
	ctx := context.WithValue(t.Context(), principalCtxKey{}, RequestPrincipal{
		UserID: "fixture-admin", Role: "dept_admin", DepartmentID: "dept-upload-test", DeptChain: []string{"dept-upload-test"},
	})
	store, err := db.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Pool.Close()
	if err = store.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	kb := uuid.NewString()
	if _, err = store.Pool.Exec(ctx, "INSERT INTO knowledge_bases(id,name,allowed_dept_ids) VALUES($1,'fixture',ARRAY['dept-upload-test'])", kb); err != nil {
		t.Fatal(err)
	}
	defer store.Pool.Exec(ctx, "DELETE FROM knowledge_bases WHERE id=$1", kb)
	f := &uploadFixture{}
	reg := &core.Registry{Storage: f, Parser: f, Knowledge: drivers.NewPGKnowledgeEngine(store, uploadEmbedder{})}
	s := Server{store: store, registry: reg}
	var body bytes.Buffer
	m := multipart.NewWriter(&body)
	part, _ := m.CreateFormFile("file", "manual.txt")
	io.WriteString(part, "A simple manual with enough content for indexing and retrieval. This is test data.")
	m.Close()
	req := httptest.NewRequestWithContext(ctx, "POST", "/upload?background=1", &body)
	req.Header.Set("Content-Type", m.FormDataContentType())
	req.SetPathValue("id", kb)
	client, disconnect := context.WithCancel(req.Context())
	w := httptest.NewRecorder()
	s.handleUploadKBFile(w, req.WithContext(client))
	disconnect()
	if w.Code != 202 {
		t.Fatal(w.Code, w.Body.String())
	}
	var res struct{ ID string }
	json.Unmarshal(w.Body.Bytes(), &res)
	wait := func(want string) {
		t.Helper()
		var status string
		for i := 0; i < 100; i++ {
			if err := store.Pool.QueryRow(ctx, "SELECT status FROM kb_documents WHERE id=$1", res.ID).Scan(&status); err != nil {
				t.Fatal(err)
			}
			if status == want {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatalf("want %s got %s", want, status)
	}
	wait("pending")
	if _, err := store.Pool.Exec(ctx, "UPDATE kb_documents SET kb_id='other' WHERE id=$1", res.ID); err == nil || !strings.Contains(err.Error(), "正在后台处理") {
		t.Fatal("move guard", err)
	}
	worker, stop := context.WithCancel(ctx)
	defer stop()
	StartUploadWorkers(worker, store, reg)
	wait("failed")
	var problem string
	if err := store.Pool.QueryRow(ctx, "SELECT parser_trace->>'processing_error' FROM kb_documents WHERE id=$1", res.ID).Scan(&problem); err != nil || problem != "parse" {
		t.Fatalf("unexpected failure code %q: %v", problem, err)
	}
	for _, code := range []int{202, 409} {
		r := httptest.NewRequestWithContext(ctx, "POST", "/reparse?retry=1", nil)
		r.SetPathValue("id", kb)
		r.SetPathValue("docId", res.ID)
		out := httptest.NewRecorder()
		s.handleReparseKBDoc(out, r)
		if out.Code != code {
			t.Fatal(out.Code, out.Body.String())
		}
	}
	wait("indexed")
	var n int
	if err := store.Pool.QueryRow(ctx, "SELECT count(*) FROM kb_chunks WHERE doc_id=$1 AND embedding IS NOT NULL", res.ID).Scan(&n); err != nil || n == 0 || f.calls.Load() != 2 {
		t.Fatal(n, err, f.calls.Load())
	}
}

type rejectedUploadStorage struct{ *uploadFixture }

func (*rejectedUploadStorage) Put(context.Context, string, io.Reader, int64, string) (core.ObjectMeta, error) {
	return core.ObjectMeta{}, errors.New("storage unavailable")
}

func TestBackgroundUploadRefusedBeforeQueue(t *testing.T) {
	f := &uploadFixture{}
	for code, reg := range map[int]*core.Registry{
		503: nil,
		502: {Storage: &rejectedUploadStorage{f}, Parser: f, Knowledge: drivers.NewPGKnowledgeEngine(&db.Store{}, uploadEmbedder{})},
	} {
		s := Server{registry: reg}
		rec := httptest.NewRecorder()
		s.queueUpload(rec, httptest.NewRequest("POST", "/", nil), "kb", "doc.txt", "", "text/plain", []byte("doc"))
		var body map[string]any
		if json.Unmarshal(rec.Body.Bytes(), &body) != nil || rec.Code != code || body["upload_retryable"] != true || body["id"] != nil || body["error"] == nil {
			t.Fatalf("expected %d before queue, got %d %s", code, rec.Code, rec.Body)
		}
	}
}

func TestBackgroundUploadQueueErrorDoesNotOfferResend(t *testing.T) {
	url := os.Getenv("CORPDOCK_UPLOAD_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires disposable upload test database")
	}
	store, err := db.Connect(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	// Force a queue write failure after the original has been stored.
	store.Close()
	f := &uploadFixture{}
	s := Server{store: store, registry: &core.Registry{
		Storage: f, Parser: f, Knowledge: drivers.NewPGKnowledgeEngine(store, uploadEmbedder{}),
	}}
	rec := httptest.NewRecorder()
	s.queueUpload(rec, httptest.NewRequest("POST", "/", nil), "kb", "doc.txt", "", "text/plain", []byte("doc"))
	var body map[string]any
	if string(f.data) != "doc" || json.Unmarshal(rec.Body.Bytes(), &body) != nil || rec.Code != 500 || body["upload_retryable"] != nil || body["error"] == nil {
		t.Fatalf("expected queue failure without resend, got %d %s", rec.Code, rec.Body)
	}
}
