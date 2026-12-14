package drivers

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestParseViaPaddleOCRVLCloud_AsyncJobsSuccess(t *testing.T) {
	var pollCount atomic.Int32
	fakeImgB64 := base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\nPADDLEIMG"))

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v2/ocr/jobs":
			if r.Header.Get("Authorization") != "bearer ai-studio-token" {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":401,"msg":"unauthorized"}`))
				return
			}
			if err := r.ParseMultipartForm(4 << 20); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if r.FormValue("model") != "PaddleOCR-VL-1.5" {
				t.Errorf("unexpected model: %s", r.FormValue("model"))
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"msg":  "ok",
				"data": map[string]any{"jobId": "job-paddle-001"},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v2/ocr/jobs/job-paddle-001":
			n := pollCount.Add(1)
			state := "running"
			var resultURL any
			if n >= 2 {
				state = "done"
				resultURL = map[string]any{"jsonUrl": srv.URL + "/results/job-paddle-001.jsonl"}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"data": map[string]any{
					"jobId":     "job-paddle-001",
					"state":     state,
					"resultUrl": resultURL,
				},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/results/job-paddle-001.jsonl":
			line1, _ := json.Marshal(map[string]any{
				"result": map[string]any{
					"layoutParsingResults": []map[string]any{
						{
							"markdown": map[string]any{
								"text":   "# 第一页扫描合同\n\n![印章](imgs/seal.png)",
								"images": map[string]string{"imgs/seal.png": fakeImgB64},
							},
						},
					},
				},
			})
			line2, _ := json.Marshal(map[string]any{
				"result": map[string]any{
					"layoutParsingResults": []map[string]any{
						{"markdown": map[string]any{"text": "## 第二页手写签字"}},
					},
				},
			})
			_, _ = w.Write([]byte(string(line1) + "\n" + string(line2) + "\n"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	store := &stubObjectStore{}
	parser := NewWeKnoraDocReaderParser("127.0.0.1:50051", "", nil, store)
	parser.PaddleOCRCloudURL = srv.URL + "/api/v2/ocr/jobs"
	parser.PaddleOCRPollInterval = 5 * time.Millisecond

	md, imgs, jobID, modelVer, err := parser.parseViaPaddleOCRVLCloud(
		context.Background(), "ai-studio-token", "", "scan.png", "png", []byte("fakepng"),
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if jobID != "job-paddle-001" || modelVer != "PaddleOCR-VL-1.5" {
		t.Fatalf("unexpected job/model: %s / %s", jobID, modelVer)
	}
	if !strings.Contains(md, "第一页扫描合同") || !strings.Contains(md, "第二页手写签字") {
		t.Fatalf("missing multi-page markdown: %s", md)
	}
	if len(imgs) != 1 || imgs[0].Filename != "seal.png" {
		t.Fatalf("expected 1 archived image, got %d", len(imgs))
	}
	if !strings.Contains(md, "/api/v1/storage/download?key=") {
		t.Fatalf("expected image URL rewritten in markdown, got: %s", md)
	}
}

func TestParseViaPaddleOCRVLCloud_SyncLayoutAndErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/layout-parsing" {
			if r.Header.Get("Authorization") != "token sync-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"result": map[string]any{
					"layoutParsingResults": []map[string]any{
						{"markdown": map[string]any{"text": "# 票据明细\n金额：100元"}},
					},
				},
			})
			return
		}
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"errorMsg":"invalid token"}`))
	}))
	defer srv.Close()

	parser := NewWeKnoraDocReaderParser("127.0.0.1:50051", "", nil, nil)
	parser.PaddleOCRCloudURL = srv.URL + "/layout-parsing"
	parser.PaddleOCRPollInterval = 5 * time.Millisecond

	md, _, _, _, err := parser.parseViaPaddleOCRVLCloud(context.Background(), "sync-tok", "", "invoice.jpg", "jpg", []byte("jpg"))
	if err != nil || !strings.Contains(md, "票据明细") {
		t.Fatalf("sync layout parsing failed: md=%q err=%v", md, err)
	}

	if _, _, _, _, err := parser.parseViaPaddleOCRVLCloud(context.Background(), "", "", "a.pdf", "pdf", []byte("x")); err == nil || !strings.Contains(err.Error(), "未配置") {
		t.Fatalf("expected missing token error, got: %v", err)
	}
	if _, _, _, _, err := parser.parseViaPaddleOCRVLCloud(context.Background(), "sync-tok", "", "a.docx", "docx", []byte("x")); err == nil || !strings.Contains(err.Error(), "不支持") {
		t.Fatalf("expected unsupported ext error, got: %v", err)
	}
}
