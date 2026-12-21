package api

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
)

// readDocumentBytes verifies the file length before the parser or sandbox sees
// the bytes. A truncated PDF can look valid until its trailer is needed.
func readDocumentBytes(src io.Reader, size, limit int64) ([]byte, error) {
	if size > limit {
		return nil, &http.MaxBytesError{Limit: limit}
	}
	var buf bytes.Buffer
	if size > 0 {
		// Leave room for ReadFrom's final EOF check without growing a large buffer.
		buf.Grow(int(size) + bytes.MinRead)
	}
	n, err := buf.ReadFrom(io.LimitReader(src, limit+1))
	if err != nil {
		return nil, err
	}
	if n > limit {
		return nil, &http.MaxBytesError{Limit: limit}
	}
	if size >= 0 && n != size {
		return nil, fmt.Errorf("文件大小不符，预期 %d 字节，实际 %d 字节", size, n)
	}
	return buf.Bytes(), nil
}

func documentTooLarge(w http.ResponseWriter, limit int64) {
	writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{
		"error": fmt.Sprintf("单文件体积超过 %d MiB 上限，请拆分后上传", limit>>20),
	})
}

func readDocumentUpload(w http.ResponseWriter, r *http.Request, limit int64) ([]byte, *multipart.FileHeader, bool) {
	// ParseMultipartForm only limits memory. Bound the body separately, with
	// space for the multipart envelope, filename and optional folder path.
	r.Body = http.MaxBytesReader(w, r.Body, limit+(1<<20))
	var tooLarge *http.MaxBytesError
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		if errors.As(err, &tooLarge) || errors.Is(err, multipart.ErrMessageTooLarge) {
			documentTooLarge(w, limit)
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart form"})
		}
		return nil, nil, false
	}
	defer r.MultipartForm.RemoveAll()
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file field is required"})
		return nil, nil, false
	}
	defer file.Close()
	data, err := readDocumentBytes(file, header.Size, limit)
	if err != nil {
		if errors.As(err, &tooLarge) {
			documentTooLarge(w, limit)
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "读取上传文件失败: " + err.Error()})
		}
		return nil, nil, false
	}
	return data, header, true
}
