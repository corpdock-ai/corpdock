package drivers

import (
	"fmt"
	"path"
	"strconv"
	"strings"
)

// sanitizeSembleWorkspacePath constrains Semble search targets strictly under /workspace
// and blocks URL cloning attempts, parent traversal, and CLI flag injection.
func sanitizeSembleWorkspacePath(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if p == "" || p == "." || p == "/workspace" || p == "/workspace/" {
		return "/workspace", nil
	}
	lower := strings.ToLower(p)
	for _, scheme := range []string{"http://", "https://", "git@", "ssh://", "file://", "ftp://"} {
		if strings.HasPrefix(lower, scheme) {
			return "", fmt.Errorf("出于安全隔离策略，sandbox_code_search 仅允许检索沙箱 /workspace 内的本地代码，禁止传入远程 URL")
		}
	}
	if strings.HasPrefix(p, "-") {
		return "", fmt.Errorf("无效的路径参数：%q", p)
	}
	// Normalize into /workspace/<rel>
	p = strings.ReplaceAll(p, "\\", "/")
	p = strings.TrimPrefix(p, "/workspace/")
	p = strings.TrimPrefix(p, "/")
	cleaned := path.Clean("/" + p)
	if cleaned == "/" || cleaned == "." {
		return "/workspace", nil
	}
	if strings.Contains(p, "..") {
		return "", fmt.Errorf("路径越界被拦截：%q", raw)
	}
	return "/workspace" + cleaned, nil
}

// sanitizeSembleRelFile validates a relative file path passed to `semble find-related`.
func sanitizeSembleRelFile(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", fmt.Errorf("file_path 不能为空")
	}
	if strings.HasPrefix(p, "-") {
		return "", fmt.Errorf("无效的文件路径：%q", p)
	}
	lower := strings.ToLower(p)
	for _, scheme := range []string{"http://", "https://", "git@", "ssh://", "file://"} {
		if strings.HasPrefix(lower, scheme) {
			return "", fmt.Errorf("禁止传入远程 URL 作为文件路径")
		}
	}
	p = strings.ReplaceAll(p, "\\", "/")
	if strings.Contains(p, "..") {
		return "", fmt.Errorf("文件路径越界被拦截：%q", raw)
	}
	p = strings.TrimPrefix(p, "/workspace/")
	p = strings.TrimPrefix(p, "./")
	cleaned := strings.TrimPrefix(path.Clean("/"+p), "/")
	if cleaned == "" || cleaned == "." {
		return "", fmt.Errorf("无效的文件路径：%q", raw)
	}
	return cleaned, nil
}

func normalizeSembleContent(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "docs", "config", "all":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "code"
	}
}

func clampInt(v, def, minV, maxV int) int {
	if v == 0 {
		return def
	}
	if v < minV {
		return minV
	}
	if v > maxV {
		return maxV
	}
	return v
}

// buildSembleSearchCmd builds a shell-free argv slice for `semble search`.
func buildSembleSearchCmd(query, targetPath, content string, topK, maxSnippetLines int) ([]string, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, fmt.Errorf("query 不能为空")
	}
	// Prevent argparse from misinterpreting a leading dash query as a CLI option
	if strings.HasPrefix(q, "-") {
		q = " " + q
	}
	wsPath, err := sanitizeSembleWorkspacePath(targetPath)
	if err != nil {
		return nil, err
	}
	ct := normalizeSembleContent(content)
	k := clampInt(topK, 5, 1, 15)
	maxLines := clampInt(maxSnippetLines, 35, 5, 80)

	return []string{
		"semble", "search",
		q, wsPath,
		"--top-k", strconv.Itoa(k),
		"--content", ct,
		"--format", "text",
		"--max-snippet-lines", strconv.Itoa(maxLines),
	}, nil
}

// buildSembleRelatedCmd builds a shell-free argv slice for `semble find-related`.
func buildSembleRelatedCmd(filePath string, line int, repoPath, content string, topK, maxSnippetLines int) ([]string, error) {
	relFile, err := sanitizeSembleRelFile(filePath)
	if err != nil {
		return nil, err
	}
	if line < 1 {
		line = 1
	}
	wsPath, err := sanitizeSembleWorkspacePath(repoPath)
	if err != nil {
		return nil, err
	}
	// If repoPath is a subdir like /workspace/repo and filePath was passed as repo/src/a.go, strip redundant prefix
	if wsPath != "/workspace" {
		subPrefix := strings.TrimPrefix(wsPath, "/workspace/") + "/"
		relFile = strings.TrimPrefix(relFile, subPrefix)
	}
	ct := normalizeSembleContent(content)
	k := clampInt(topK, 5, 1, 15)
	maxLines := clampInt(maxSnippetLines, 35, 5, 80)

	return []string{
		"semble", "find-related",
		relFile, strconv.Itoa(line), wsPath,
		"--top-k", strconv.Itoa(k),
		"--content", ct,
		"--format", "text",
		"--max-snippet-lines", strconv.Itoa(maxLines),
	}, nil
}
