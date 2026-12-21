package api

import (
	"bytes"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReadDocumentBytes(t *testing.T) {
	const pdf = "%PDF-1.7\nbody\n%%EOF"
	const limit = int64(len(pdf))
	for _, tc := range []struct {
		name     string
		data     string
		size     int64
		badSize  bool
		tooLarge bool
	}{
		{"exact limit", pdf, limit, false, false},
		{"unknown size", pdf, -1, false, false},
		{"truncated object", pdf[:10], limit, true, false},
		{"incorrect metadata", pdf, 10, true, false},
		{"oversized metadata", pdf, limit + 1, false, true},
		{"oversized stream", pdf + "!", -1, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := readDocumentBytes(strings.NewReader(tc.data), tc.size, limit)
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) != tc.tooLarge || (err != nil) != (tc.badSize || tc.tooLarge) {
				t.Fatalf("unexpected error: %v", err)
			}
			if err != nil && got != nil {
				t.Fatal("returned a partial file on error")
			}
			if err == nil && string(got) != pdf {
				t.Fatalf("lost PDF trailer: %q", got)
			}
		})
	}
}

func TestDocumentUploadLimits(t *testing.T) {
	const limit = 1 << 20
	for _, tc := range []struct {
		name string
		size int
		want int
	}{
		{"full file plus form fields", limit, http.StatusOK},
		{"one byte over file limit", limit + 1, http.StatusRequestEntityTooLarge},
		{"over total body limit", 2 * limit, http.StatusRequestEntityTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			file, err := form.CreateFormFile("file", "manual.pdf")
			if err != nil {
				t.Fatal(err)
			}
			want := bytes.Repeat([]byte("x"), tc.size)
			copy(want[len(want)-5:], "%%EOF")
			if _, err := file.Write(want); err != nil {
				t.Fatal(err)
			}
			if err := form.WriteField("source_path", "docs/manual.pdf"); err != nil {
				t.Fatal(err)
			}
			if err := form.Close(); err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/upload", &body)
			req.Header.Set("Content-Type", form.FormDataContentType())
			w := httptest.NewRecorder()
			data, header, ok := readDocumentUpload(w, req, limit)
			if ok != (tc.want == http.StatusOK) || w.Code != tc.want {
				t.Fatalf("got ok=%t, status=%d, response=%s", ok, w.Code, w.Body)
			}
			if ok && (header.Filename != "manual.pdf" || !bytes.Equal(data, want) || req.FormValue("source_path") != "docs/manual.pdf") {
				t.Fatal("incomplete file or missing folder metadata")
			}
			if !ok && (data != nil || header != nil) {
				t.Fatal("oversized upload returned partial content")
			}
		})
	}
}
