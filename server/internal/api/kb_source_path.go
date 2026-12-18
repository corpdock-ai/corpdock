package api

import (
	"fmt"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"
)

// normalizeKBSourcePath validates a browser/ZIP relative path without interpreting it as a disk path.
func normalizeKBSourcePath(raw, filename string) (string, error) {
	if raw == "" {
		return "", nil
	}
	if len(raw) > 4096 || !utf8.ValidString(raw) {
		return "", fmt.Errorf("文档相对路径无效")
	}
	normalized := strings.ReplaceAll(raw, "\\", "/")
	for _, part := range strings.Split(normalized, "/") {
		if part == "" || part == "." || part == ".." || strings.ContainsRune(part, ':') || strings.IndexFunc(part, unicode.IsControl) >= 0 {
			return "", fmt.Errorf("文档相对路径无效")
		}
	}
	if path.Base(normalized) != filename {
		return "", fmt.Errorf("文档相对路径与文件名不一致")
	}
	if !strings.ContainsRune(normalized, '/') {
		return "", nil
	}
	return normalized, nil
}
