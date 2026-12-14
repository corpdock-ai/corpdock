package drivers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/google/uuid"
)

const (
	defaultPaddleOCRCloudJobsURL = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs"
	defaultPaddleOCRCloudModel   = "PaddleOCR-VL-1.5"
)

func isPaddleOCRCloudSupportedExt(ext string) bool {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "pdf", "png", "jpg", "jpeg", "webp", "bmp", "gif", "tiff":
		return true
	}
	return false
}

func (w *WeKnoraDocReaderParser) paddleOCRCloudJobsURL() string {
	if strings.TrimSpace(w.PaddleOCRCloudURL) != "" {
		return strings.TrimRight(strings.TrimSpace(w.PaddleOCRCloudURL), "/")
	}
	return defaultPaddleOCRCloudJobsURL
}

func (w *WeKnoraDocReaderParser) paddleOCRHTTPClient() *http.Client {
	if w.PaddleOCRHTTPClient != nil {
		return w.PaddleOCRHTTPClient
	}
	return &http.Client{Timeout: 60 * time.Second}
}

func (w *WeKnoraDocReaderParser) paddleOCRPollInterval() time.Duration {
	if w.PaddleOCRPollInterval > 0 {
		return w.PaddleOCRPollInterval
	}
	return 2 * time.Second
}

// parseViaPaddleOCRVLCloud calls Baidu AI Studio PaddleOCR-VL Cloud API:
//   - Default mode: Async Jobs API (POST /api/v2/ocr/jobs multipart -> poll GET /{jobId} -> fetch jsonUrl JSONL)
//   - Sync mode (if URL ends with /layout-parsing): POST base64 JSON -> parse layoutParsingResults directly
func (w *WeKnoraDocReaderParser) parseViaPaddleOCRVLCloud(
	ctx context.Context,
	token string,
	modelOverride string,
	filename string,
	ext string,
	data []byte,
) (string, []core.ParsedImageAsset, string, string, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return "", nil, "", "", fmt.Errorf("未配置 PaddleOCR-VL Cloud API Key (AI Studio Token)")
	}
	normExt := strings.ToLower(strings.TrimPrefix(ext, "."))
	if !isPaddleOCRCloudSupportedExt(normExt) {
		return "", nil, "", "", fmt.Errorf("PaddleOCR-VL Cloud 不支持 .%s 格式（仅支持 PDF 与常见图片）", normExt)
	}

	modelName := strings.TrimSpace(modelOverride)
	if modelName == "" {
		modelName = defaultPaddleOCRCloudModel
	}

	endpoint := w.paddleOCRCloudJobsURL()
	if strings.HasSuffix(strings.ToLower(endpoint), "/layout-parsing") {
		md, imgs, err := w.parseViaPaddleOCRSyncLayout(ctx, endpoint, token, normExt, data)
		return md, imgs, "", modelName, err
	}

	return w.parseViaPaddleOCRAsyncJobs(ctx, endpoint, token, modelName, filename, data)
}

func (w *WeKnoraDocReaderParser) parseViaPaddleOCRAsyncJobs(
	ctx context.Context,
	jobsURL string,
	token string,
	modelName string,
	filename string,
	data []byte,
) (string, []core.ParsedImageAsset, string, string, error) {
	client := w.paddleOCRHTTPClient()

	// Step 1: Multipart upload to POST /api/v2/ocr/jobs
	var formBuf bytes.Buffer
	mw := multipart.NewWriter(&formBuf)
	_ = mw.WriteField("model", modelName)
	optBytes, _ := json.Marshal(map[string]any{
		"useDocOrientationClassify": false,
		"useDocUnwarping":           false,
		"useChartRecognition":       true,
	})
	_ = mw.WriteField("optionalPayload", string(optBytes))

	part, err := mw.CreateFormFile("file", filepath.Base(filename))
	if err != nil {
		return "", nil, "", modelName, fmt.Errorf("构造 PaddleOCR 上传表单失败: %w", err)
	}
	if _, err := part.Write(data); err != nil {
		return "", nil, "", modelName, fmt.Errorf("写入上传文件内容失败: %w", err)
	}
	if err := mw.Close(); err != nil {
		return "", nil, "", modelName, fmt.Errorf("封装上传表单失败: %w", err)
	}

	req1, err := http.NewRequestWithContext(ctx, http.MethodPost, jobsURL, &formBuf)
	if err != nil {
		return "", nil, "", modelName, fmt.Errorf("构造 PaddleOCR 任务请求失败: %w", err)
	}
	req1.Header.Set("Content-Type", mw.FormDataContentType())
	req1.Header.Set("Authorization", "bearer "+token)

	resp1, err := client.Do(req1)
	if err != nil {
		return "", nil, "", modelName, fmt.Errorf("连接 PaddleOCR-VL Cloud 失败: %w", err)
	}
	body1, _ := io.ReadAll(io.LimitReader(resp1.Body, 1<<20))
	resp1.Body.Close()

	if resp1.StatusCode >= 300 {
		return "", nil, "", modelName, fmt.Errorf("PaddleOCR-VL Cloud 鉴权/提交失败 (HTTP %d): %s", resp1.StatusCode, strings.TrimSpace(string(body1)))
	}

	var submitResp struct {
		Code      int    `json:"code"`
		ErrorCode int    `json:"errorCode"`
		Msg       string `json:"msg"`
		ErrorMsg  string `json:"errorMsg"`
		Data      struct {
			JobID string `json:"jobId"`
		} `json:"data"`
		Result struct {
			JobID string `json:"jobId"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body1, &submitResp); err != nil {
		return "", nil, "", modelName, fmt.Errorf("解析 PaddleOCR 任务响应失败: %w", err)
	}
	if submitResp.Code != 0 || submitResp.ErrorCode != 0 {
		errMsg := firstNonEmpty(submitResp.ErrorMsg, submitResp.Msg, string(body1))
		return "", nil, "", modelName, fmt.Errorf("PaddleOCR-VL Cloud 提交被拒绝 (code=%d/%d): %s", submitResp.Code, submitResp.ErrorCode, errMsg)
	}
	jobID := firstNonEmpty(submitResp.Data.JobID, submitResp.Result.JobID)
	if jobID == "" {
		return "", nil, "", modelName, fmt.Errorf("PaddleOCR-VL Cloud 未返回 jobId: %s", strings.TrimSpace(string(body1)))
	}

	// Step 2: Poll GET /api/v2/ocr/jobs/{jobId} until done or failed
	pollURL := jobsURL + "/" + url.PathEscape(jobID)
	pollDeadline := time.Now().Add(180 * time.Second)
	pollInterval := w.paddleOCRPollInterval()

	var resultJSONURL string
	for {
		if time.Now().After(pollDeadline) {
			return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR-VL Cloud 解析超时 (job=%s)", jobID)
		}
		select {
		case <-ctx.Done():
			return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR-VL Cloud 解析已取消: %w", ctx.Err())
		case <-time.After(pollInterval):
		}

		req2, err := http.NewRequestWithContext(ctx, http.MethodGet, pollURL, nil)
		if err != nil {
			return "", nil, jobID, modelName, fmt.Errorf("构造 PaddleOCR 轮询请求失败: %w", err)
		}
		req2.Header.Set("Authorization", "bearer "+token)

		resp2, err := client.Do(req2)
		if err != nil {
			return "", nil, jobID, modelName, fmt.Errorf("轮询 PaddleOCR 状态失败: %w", err)
		}
		body2, _ := io.ReadAll(io.LimitReader(resp2.Body, 1<<20))
		resp2.Body.Close()
		if resp2.StatusCode >= 300 {
			return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR 轮询返回 HTTP %d: %s", resp2.StatusCode, strings.TrimSpace(string(body2)))
		}

		var pollResp struct {
			Code      int             `json:"code"`
			ErrorCode int             `json:"errorCode"`
			Msg       string          `json:"msg"`
			ErrorMsg  string          `json:"errorMsg"`
			Data      json.RawMessage `json:"data"`
			Result    json.RawMessage `json:"result"`
		}
		if err := json.Unmarshal(body2, &pollResp); err != nil {
			return "", nil, jobID, modelName, fmt.Errorf("解析 PaddleOCR 轮询响应失败: %w", err)
		}
		if pollResp.Code != 0 || pollResp.ErrorCode != 0 {
			errMsg := firstNonEmpty(pollResp.ErrorMsg, pollResp.Msg, string(body2))
			return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR 轮询错误: %s", errMsg)
		}

		nodeRaw := pollResp.Data
		if len(nodeRaw) == 0 || string(nodeRaw) == "null" {
			nodeRaw = pollResp.Result
		}
		var node struct {
			State     string          `json:"state"`
			Status    string          `json:"status"`
			ErrorMsg  string          `json:"errorMsg"`
			Msg       string          `json:"msg"`
			ResultURL json.RawMessage `json:"resultUrl"`
		}
		if err := json.Unmarshal(nodeRaw, &node); err != nil {
			return "", nil, jobID, modelName, fmt.Errorf("解析 PaddleOCR 任务节点失败: %w", err)
		}

		st := strings.ToLower(strings.TrimSpace(firstNonEmpty(node.State, node.Status)))
		switch st {
		case "done", "success", "succeeded", "completed":
			resultJSONURL = extractPaddleResultURL(node.ResultURL)
			if resultJSONURL == "" {
				return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR 解析完成但未返回 resultUrl.jsonUrl")
			}
		case "failed", "error":
			errMsg := firstNonEmpty(node.ErrorMsg, node.Msg, "云端任务状态为 failed")
			return "", nil, jobID, modelName, fmt.Errorf("PaddleOCR-VL Cloud 任务失败: %s", errMsg)
		default:
			// pending | running | queued
			continue
		}
		if resultJSONURL != "" {
			break
		}
	}

	// Step 3: Download JSONL / JSON result file and extract Markdown + images
	req3, err := http.NewRequestWithContext(ctx, http.MethodGet, resultJSONURL, nil)
	if err != nil {
		return "", nil, jobID, modelName, fmt.Errorf("构造 PaddleOCR 结果下载请求失败: %w", err)
	}
	resp3, err := client.Do(req3)
	if err != nil {
		return "", nil, jobID, modelName, fmt.Errorf("下载 PaddleOCR 解析结果失败: %w", err)
	}
	resBytes, rErr := io.ReadAll(io.LimitReader(resp3.Body, 50<<20))
	resp3.Body.Close()
	if rErr != nil {
		return "", nil, jobID, modelName, fmt.Errorf("读取 PaddleOCR 解析结果失败: %w", rErr)
	}
	if resp3.StatusCode >= 300 {
		return "", nil, jobID, modelName, fmt.Errorf("下载 PaddleOCR 结果返回 HTTP %d", resp3.StatusCode)
	}

	md, assets, err := w.extractPaddleMarkdownAndImages(ctx, resBytes, client)
	if err != nil {
		return "", nil, jobID, modelName, err
	}
	return md, assets, jobID, modelName, nil
}

func (w *WeKnoraDocReaderParser) parseViaPaddleOCRSyncLayout(
	ctx context.Context,
	endpoint string,
	token string,
	normExt string,
	data []byte,
) (string, []core.ParsedImageAsset, error) {
	fileType := 1 // image
	if normExt == "pdf" {
		fileType = 0
	}
	payload, _ := json.Marshal(map[string]any{
		"file":                      base64.StdEncoding.EncodeToString(data),
		"fileType":                  fileType,
		"useDocOrientationClassify": true,
		"useDocUnwarping":           true,
		"useChartRecognition":       true,
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", nil, fmt.Errorf("构造 PaddleOCR 同步请求失败: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "token "+token)

	client := w.paddleOCRHTTPClient()
	resp, err := client.Do(req)
	if err != nil {
		return "", nil, fmt.Errorf("连接 PaddleOCR Layout-Parsing 服务失败: %w", err)
	}
	body, rErr := io.ReadAll(io.LimitReader(resp.Body, 50<<20))
	resp.Body.Close()
	if rErr != nil {
		return "", nil, fmt.Errorf("读取 PaddleOCR 响应失败: %w", rErr)
	}
	if resp.StatusCode >= 300 {
		return "", nil, fmt.Errorf("PaddleOCR Layout-Parsing 返回 HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return w.extractPaddleMarkdownAndImages(ctx, body, client)
}

func extractPaddleResultURL(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return ""
	}
	var direct string
	if json.Unmarshal(raw, &direct) == nil && strings.TrimSpace(direct) != "" {
		return strings.TrimSpace(direct)
	}
	var obj struct {
		JSONUrl     string `json:"jsonUrl"`
		MarkdownURL string `json:"markdownUrl"`
	}
	if json.Unmarshal(raw, &obj) == nil {
		return firstNonEmpty(obj.JSONUrl, obj.MarkdownURL)
	}
	return ""
}

type paddleLayoutEntry struct {
	Markdown struct {
		Text   string            `json:"text"`
		Images map[string]string `json:"images"`
	} `json:"markdown"`
}

func (w *WeKnoraDocReaderParser) extractPaddleMarkdownAndImages(
	ctx context.Context,
	raw []byte,
	client *http.Client,
) (string, []core.ParsedImageAsset, error) {
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	var mdParts []string
	rawImages := map[string]string{}

	parseOneJSON := func(b []byte) bool {
		var envelope struct {
			Result struct {
				LayoutParsingResults []paddleLayoutEntry `json:"layoutParsingResults"`
				Markdown             json.RawMessage     `json:"markdown"`
				Images               map[string]string   `json:"images"`
			} `json:"result"`
			LayoutParsingResults []paddleLayoutEntry `json:"layoutParsingResults"`
		}
		if json.Unmarshal(b, &envelope) != nil {
			return false
		}
		entries := envelope.Result.LayoutParsingResults
		if len(entries) == 0 {
			entries = envelope.LayoutParsingResults
		}
		if len(entries) > 0 {
			for _, item := range entries {
				if txt := strings.TrimSpace(item.Markdown.Text); txt != "" {
					mdParts = append(mdParts, txt)
				}
				for k, v := range item.Markdown.Images {
					if strings.TrimSpace(k) != "" && strings.TrimSpace(v) != "" {
						rawImages[k] = v
					}
				}
			}
			return true
		}
		// Fallback shape: result.markdown as string or {text, images}
		if len(envelope.Result.Markdown) > 0 {
			var mdStr string
			if json.Unmarshal(envelope.Result.Markdown, &mdStr) == nil && strings.TrimSpace(mdStr) != "" {
				mdParts = append(mdParts, strings.TrimSpace(mdStr))
				for k, v := range envelope.Result.Images {
					rawImages[k] = v
				}
				return true
			}
			var mdObj struct {
				Text   string            `json:"text"`
				Images map[string]string `json:"images"`
			}
			if json.Unmarshal(envelope.Result.Markdown, &mdObj) == nil && strings.TrimSpace(mdObj.Text) != "" {
				mdParts = append(mdParts, strings.TrimSpace(mdObj.Text))
				for k, v := range mdObj.Images {
					rawImages[k] = v
				}
				return true
			}
		}
		return false
	}

	// Try whole document first; if multi-line JSONL, parse line by line
	if !parseOneJSON(raw) {
		for _, line := range lines {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			parseOneJSON([]byte(line))
		}
	}

	markdown := strings.TrimSpace(strings.Join(mdParts, "\n\n"))
	if markdown == "" {
		return "", nil, fmt.Errorf("PaddleOCR-VL Cloud 返回结果中未提取到有效 Markdown 文本")
	}

	// Archive any extracted images (URL or base64) into CorpDock ObjectStore & rewrite Markdown links
	imgBatchKey := uuid.NewString()[:8]
	assets := make([]core.ParsedImageAsset, 0, len(rawImages))
	for refPath, imgVal := range rawImages {
		var imgBytes []byte
		trimmedVal := strings.TrimSpace(imgVal)
		if strings.HasPrefix(trimmedVal, "http://") || strings.HasPrefix(trimmedVal, "https://") {
			if req, err := http.NewRequestWithContext(ctx, http.MethodGet, trimmedVal, nil); err == nil {
				if resp, err := client.Do(req); err == nil {
					if resp.StatusCode < 300 {
						imgBytes, _ = io.ReadAll(io.LimitReader(resp.Body, 16<<20))
					}
					resp.Body.Close()
				}
			}
		} else {
			if idx := strings.Index(trimmedVal, ","); idx >= 0 && strings.Contains(trimmedVal[:idx], "base64") {
				trimmedVal = trimmedVal[idx+1:]
			}
			imgBytes, _ = base64.StdEncoding.DecodeString(trimmedVal)
		}
		if len(imgBytes) == 0 {
			continue
		}
		base := filepath.Base(strings.TrimPrefix(filepath.ToSlash(refPath), "./"))
		if base == "" || base == "." || base == "/" {
			base = fmt.Sprintf("paddle-img-%d.png", len(assets)+1)
		}
		fExt := strings.ToLower(strings.TrimPrefix(filepath.Ext(base), "."))
		mt := mimeForExt(fExt)
		asset := core.ParsedImageAsset{
			Filename:    base,
			MimeType:    mt,
			OriginalRef: refPath,
			Data:        imgBytes,
		}
		if w.ObjectStore != nil {
			objKey := fmt.Sprintf("kb-images/%s/%s", imgBatchKey, base)
			if meta, putErr := w.ObjectStore.Put(ctx, objKey, bytes.NewReader(imgBytes), int64(len(imgBytes)), mt); putErr == nil {
				asset.ObjectKey = meta.Key
				asset.PublicURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
				markdown = strings.ReplaceAll(markdown, "("+refPath+")", "("+asset.PublicURL+")")
				markdown = strings.ReplaceAll(markdown, `src="`+refPath+`"`, `src="`+asset.PublicURL+`"`)
			}
		}
		assets = append(assets, asset)
	}

	return markdown, assets, nil
}
