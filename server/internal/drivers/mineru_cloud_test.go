package drivers

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

type stubObjectStore struct {
	saved map[string][]byte
}

func (s *stubObjectStore) Name() string     { return "stub" }
func (s *stubObjectStore) Provider() string { return "stub" }
func (s *stubObjectStore) Put(_ context.Context, key string, r io.Reader, _ int64, contentType string) (core.ObjectMeta, error) {
	b, _ := io.ReadAll(r)
	if s.saved == nil {
		s.saved = map[string][]byte{}
	}
	s.saved[key] = b
	return core.ObjectMeta{Key: key, Size: int64(len(b)), ContentType: contentType, Provider: "stub"}, nil
}
func (s *stubObjectStore) Get(_ context.Context, key string) (io.ReadCloser, core.ObjectMeta, error) {
	return io.NopCloser(bytes.NewReader(s.saved[key])), core.ObjectMeta{Key: key}, nil
}
func (s *stubObjectStore) Delete(_ context.Context, key string) error {
	delete(s.saved, key)
	return nil
}
func (s *stubObjectStore) List(_ context.Context, _ string, _ int) ([]core.ObjectMeta, error) {
	return nil, nil
}
func (s *stubObjectStore) Stat(_ context.Context, key string) (core.ObjectMeta, error) {
	return core.ObjectMeta{Key: key, Size: int64(len(s.saved[key]))}, nil
}
func (s *stubObjectStore) HealthCheck(_ context.Context) error { return nil }

func buildTestMinerUZip(t *testing.T, md string, images map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("full.md")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte(md))
	for name, content := range images {
		iw, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = iw.Write(content)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestParseViaMinerUCloud_Success(t *testing.T) {
	var pollCount atomic.Int32
	var uploadedBytes []byte
	zipBytes := buildTestMinerUZip(t, "# 测试标题\n\n![图表](images/chart1.png)\n", map[string][]byte{
		"images/chart1.png": []byte("\x89PNG\r\n\x1a\nFAKEPNG"),
	})

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v4/file-urls/batch":
			if r.Header.Get("Authorization") != "Bearer test-token" {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"msgCode":"A0202","msg":"user authenticate failed"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"msg":  "ok",
				"data": map[string]any{
					"batch_id":  "batch-123",
					"file_urls": []string{srv.URL + "/oss-upload/doc.pdf"},
				},
			})
		case r.Method == http.MethodPut && r.URL.Path == "/oss-upload/doc.pdf":
			uploadedBytes, _ = io.ReadAll(r.Body)
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v4/extract-results/batch/batch-123":
			n := pollCount.Add(1)
			state := "running"
			zipURL := ""
			if n >= 2 {
				state = "done"
				zipURL = srv.URL + "/result.zip"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"msg":  "ok",
				"data": map[string]any{
					"batch_id": "batch-123",
					"extract_result": []map[string]any{
						{"file_name": "sample.pdf", "state": state, "full_zip_url": zipURL},
					},
				},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/result.zip":
			w.Header().Set("Content-Type", "application/zip")
			_, _ = w.Write(zipBytes)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	store := &stubObjectStore{}
	parser := NewWeKnoraDocReaderParser("127.0.0.1:50051", "", nil, store)
	parser.MinerUCloudBaseURL = srv.URL
	parser.MinerUPollInterval = 5 * time.Millisecond

	md, imgs, batchID, modelVer, err := parser.parseViaMinerUCloud(context.Background(), "test-token", "sample.pdf", "pdf", []byte("%PDF-1.4 fake"))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if batchID != "batch-123" || modelVer != "vlm" {
		t.Fatalf("unexpected batch/model: %s / %s", batchID, modelVer)
	}
	if string(uploadedBytes) != "%PDF-1.4 fake" {
		t.Fatalf("uploaded bytes mismatch: %q", string(uploadedBytes))
	}
	if len(imgs) != 1 || imgs[0].Filename != "chart1.png" {
		t.Fatalf("expected 1 extracted image, got %d", len(imgs))
	}
	if !strings.Contains(md, "/api/v1/storage/download?key=") {
		t.Fatalf("expected markdown image link rewritten to ObjectStore URL, got: %s", md)
	}
}

func TestParseViaMinerUCloud_AuthAndFailedState(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"msgCode":"A0202","msg":"user authenticate failed"}`))
	}))
	defer srv.Close()

	parser := NewWeKnoraDocReaderParser("127.0.0.1:50051", "", nil, nil)
	parser.MinerUCloudBaseURL = srv.URL
	parser.MinerUPollInterval = 5 * time.Millisecond

	if _, _, _, _, err := parser.parseViaMinerUCloud(context.Background(), "", "a.pdf", "pdf", []byte("x")); err == nil || !strings.Contains(err.Error(), "未配置") {
		t.Fatalf("expected missing token error, got: %v", err)
	}
	if _, _, _, _, err := parser.parseViaMinerUCloud(context.Background(), "bad-token", "a.pdf", "pdf", []byte("x")); err == nil || !strings.Contains(err.Error(), "401") {
		t.Fatalf("expected 401 error, got: %v", err)
	}
}
