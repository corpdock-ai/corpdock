package drivers

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/google/uuid"
)

const defaultMinerUCloudBaseURL = "https://mineru.net"

func isMinerUCloudSupportedExt(ext string) bool {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "pdf", "doc", "docx", "ppt", "pptx", "png", "jpg", "jpeg", "html", "htm":
		return true
	}
	return false
}

func (w *WeKnoraDocReaderParser) mineruCloudBaseURL() string {
	if strings.TrimSpace(w.MinerUCloudBaseURL) != "" {
		return strings.TrimRight(strings.TrimSpace(w.MinerUCloudBaseURL), "/")
	}
	return defaultMinerUCloudBaseURL
}

func (w *WeKnoraDocReaderParser) mineruHTTPClient() *http.Client {
	if w.MinerUHTTPClient != nil {
		return w.MinerUHTTPClient
	}
	return &http.Client{Timeout: 60 * time.Second}
}

func (w *WeKnoraDocReaderParser) mineruPollInterval() time.Duration {
	if w.MinerUPollInterval > 0 {
		return w.MinerUPollInterval
	}
	return 2 * time.Second
}

// parseViaMinerUCloud calls MinerU Cloud v4 batch pre-signed upload -> poll -> download ZIP -> extract Markdown & images.
func (w *WeKnoraDocReaderParser) parseViaMinerUCloud(
	ctx context.Context,
	token string,
	filename string,
	ext string,
	data []byte,
) (string, []core.ParsedImageAsset, string, string, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return "", nil, "", "", fmt.Errorf("未配置 MinerU Cloud API Token")
	}
	normExt := strings.ToLower(strings.TrimPrefix(ext, "."))
	if !isMinerUCloudSupportedExt(normExt) {
		return "", nil, "", "", fmt.Errorf("MinerU Cloud 不支持 .%s 格式", normExt)
	}

	modelVersion := "vlm"
	if normExt == "html" || normExt == "htm" {
		modelVersion = "MinerU-HTML"
	}

	baseURL := w.mineruCloudBaseURL()
	client := w.mineruHTTPClient()

	// Step 1: Request pre-signed OSS upload URL
	reqPayload, _ := json.Marshal(map[string]any{
		"files": []map[string]any{
			{
				"name":   filepath.Base(filename),
				"is_ocr": true,
			},
		},
		"model_version":  modelVersion,
		"enable_formula": true,
		"enable_table":   true,
		"language":       "ch",
	})

	req1, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/api/v4/file-urls/batch", bytes.NewReader(reqPayload))
	if err != nil {
		return "", nil, "", modelVersion, fmt.Errorf("构造 MinerU 上传申请失败: %w", err)
	}
	req1.Header.Set("Content-Type", "application/json")
	req1.Header.Set("Authorization", "Bearer "+token)

	resp1, err := client.Do(req1)
	if err != nil {
		return "", nil, "", modelVersion, fmt.Errorf("连接 MinerU Cloud 失败: %w", err)
	}
	body1, _ := io.ReadAll(io.LimitReader(resp1.Body, 1<<20))
	resp1.Body.Close()

	if resp1.StatusCode >= 300 {
		return "", nil, "", modelVersion, fmt.Errorf("MinerU 鉴权/申请失败 (HTTP %d): %s", resp1.StatusCode, strings.TrimSpace(string(body1)))
	}

	var batchResp struct {
		Code    int    `json:"code"`
		Msg     string `json:"msg"`
		MsgCode string `json:"msgCode"`
		Data    struct {
			BatchID  string   `json:"batch_id"`
			FileURLs []string `json:"file_urls"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body1, &batchResp); err != nil {
		return "", nil, "", modelVersion, fmt.Errorf("解析 MinerU 上传响应失败: %w", err)
	}
	if batchResp.Code != 0 || batchResp.Data.BatchID == "" || len(batchResp.Data.FileURLs) == 0 {
		msg := strings.TrimSpace(batchResp.Msg)
		if msg == "" {
			msg = string(body1)
		}
		return "", nil, "", modelVersion, fmt.Errorf("MinerU 返回异常 (code=%d %s): %s", batchResp.Code, batchResp.MsgCode, msg)
	}

	batchID := batchResp.Data.BatchID
	uploadURL := batchResp.Data.FileURLs[0]

	// Step 2: PUT raw binary to pre-signed OSS URL (do NOT set Content-Type so OSS signature matches)
	req2, err := http.NewRequestWithContext(ctx, http.MethodPut, uploadURL, bytes.NewReader(data))
	if err != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("构造 OSS 上传请求失败: %w", err)
	}
	req2.ContentLength = int64(len(data))
	resp2, err := client.Do(req2)
	if err != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("上传文件到 MinerU OSS 失败: %w", err)
	}
	body2, _ := io.ReadAll(io.LimitReader(resp2.Body, 64<<10))
	resp2.Body.Close()
	if resp2.StatusCode >= 300 {
		return "", nil, batchID, modelVersion, fmt.Errorf("MinerU OSS 上传被拒绝 (HTTP %d): %s", resp2.StatusCode, strings.TrimSpace(string(body2)))
	}

	// Step 3: Poll extraction batch results until done/failed or timeout
	pollURL := baseURL + "/api/v4/extract-results/batch/" + url.PathEscape(batchID)
	pollDeadline := time.Now().Add(180 * time.Second)
	pollInterval := w.mineruPollInterval()

	var fullZipURL string
	for {
		if time.Now().After(pollDeadline) {
			return "", nil, batchID, modelVersion, fmt.Errorf("MinerU Cloud 解析超时 (batch=%s)", batchID)
		}
		select {
		case <-ctx.Done():
			return "", nil, batchID, modelVersion, fmt.Errorf("MinerU Cloud 解析已取消: %w", ctx.Err())
		case <-time.After(pollInterval):
		}

		req3, err := http.NewRequestWithContext(ctx, http.MethodGet, pollURL, nil)
		if err != nil {
			return "", nil, batchID, modelVersion, fmt.Errorf("构造轮询请求失败: %w", err)
		}
		req3.Header.Set("Authorization", "Bearer "+token)

		resp3, err := client.Do(req3)
		if err != nil {
			return "", nil, batchID, modelVersion, fmt.Errorf("轮询 MinerU 状态失败: %w", err)
		}
		body3, _ := io.ReadAll(io.LimitReader(resp3.Body, 1<<20))
		resp3.Body.Close()
		if resp3.StatusCode >= 300 {
			return "", nil, batchID, modelVersion, fmt.Errorf("MinerU 轮询返回 HTTP %d: %s", resp3.StatusCode, strings.TrimSpace(string(body3)))
		}

		var pollResp struct {
			Code int    `json:"code"`
			Msg  string `json:"msg"`
			Data struct {
				BatchID       string `json:"batch_id"`
				ExtractResult []struct {
					FileName   string `json:"file_name"`
					State      string `json:"state"`
					ErrMsg     string `json:"err_msg"`
					FullZipURL string `json:"full_zip_url"`
				} `json:"extract_result"`
			} `json:"data"`
		}
		if err := json.Unmarshal(body3, &pollResp); err != nil {
			return "", nil, batchID, modelVersion, fmt.Errorf("解析 MinerU 轮询 JSON 失败: %w", err)
		}
		if pollResp.Code != 0 {
			return "", nil, batchID, modelVersion, fmt.Errorf("MinerU 轮询业务错误 (code=%d): %s", pollResp.Code, pollResp.Msg)
		}
		if len(pollResp.Data.ExtractResult) == 0 {
			continue
		}
		item := pollResp.Data.ExtractResult[0]
		switch strings.ToLower(strings.TrimSpace(item.State)) {
		case "done":
			fullZipURL = strings.TrimSpace(item.FullZipURL)
			if fullZipURL == "" {
				return "", nil, batchID, modelVersion, fmt.Errorf("MinerU 解析完成但未返回 full_zip_url")
			}
		case "failed":
			errMsg := strings.TrimSpace(item.ErrMsg)
			if errMsg == "" {
				errMsg = "云端任务状态为 failed"
			}
			return "", nil, batchID, modelVersion, fmt.Errorf("MinerU Cloud 任务失败: %s", errMsg)
		default:
			// waiting-file | pending | running | converting
			continue
		}
		if fullZipURL != "" {
			break
		}
	}

	// Step 4: Download ZIP and extract Markdown + images
	req4, err := http.NewRequestWithContext(ctx, http.MethodGet, fullZipURL, nil)
	if err != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("构造结果下载请求失败: %w", err)
	}
	resp4, err := client.Do(req4)
	if err != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("下载 MinerU 结果压缩包失败: %w", err)
	}
	zipBytes, rErr := io.ReadAll(io.LimitReader(resp4.Body, 100<<20))
	resp4.Body.Close()
	if rErr != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("读取 MinerU 压缩包失败: %w", rErr)
	}
	if resp4.StatusCode >= 300 {
		return "", nil, batchID, modelVersion, fmt.Errorf("下载 MinerU 结果压缩包返回 HTTP %d", resp4.StatusCode)
	}

	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return "", nil, batchID, modelVersion, fmt.Errorf("解压 MinerU 结果失败: %w", err)
	}

	var markdown string
	var mdPriority int // 2 = full.md, 1 = any .md
	imgBatchKey := uuid.NewString()[:8]
	assets := make([]core.ParsedImageAsset, 0)

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		entryName := strings.TrimPrefix(filepath.ToSlash(f.Name), "./")
		base := filepath.Base(entryName)
		fExt := strings.ToLower(strings.TrimPrefix(filepath.Ext(base), "."))

		if fExt == "md" {
			prio := 1
			if strings.EqualFold(base, "full.md") {
				prio = 2
			}
			rc, openErr := f.Open()
			if openErr != nil {
				continue
			}
			b, readErr := io.ReadAll(io.LimitReader(rc, 20<<20))
			rc.Close()
			if readErr == nil && (prio > mdPriority || (prio == mdPriority && len(b) > len(markdown))) {
				markdown = string(b)
				mdPriority = prio
			}
			continue
		}

		if isImageExt(fExt) {
			rc, openErr := f.Open()
			if openErr != nil {
				continue
			}
			imgBytes, readErr := io.ReadAll(io.LimitReader(rc, 16<<20))
			rc.Close()
			if readErr != nil || len(imgBytes) == 0 {
				continue
			}
			mt := mimeForExt(fExt)
			asset := core.ParsedImageAsset{
				Filename:    base,
				MimeType:    mt,
				OriginalRef: entryName,
				Data:        imgBytes,
			}
			if w.ObjectStore != nil {
				objKey := fmt.Sprintf("kb-images/%s/%s", imgBatchKey, base)
				if meta, putErr := w.ObjectStore.Put(ctx, objKey, bytes.NewReader(imgBytes), int64(len(imgBytes)), mt); putErr == nil {
					asset.ObjectKey = meta.Key
					asset.PublicURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
				}
			}
			assets = append(assets, asset)
		}
	}

	if strings.TrimSpace(markdown) == "" {
		return "", nil, batchID, modelVersion, fmt.Errorf("MinerU 结果压缩包中未找到有效 Markdown")
	}

	// Rewrite extracted relative image references to CorpDock ObjectStore public URLs
	for _, asset := range assets {
		if asset.PublicURL == "" {
			continue
		}
		candidates := []string{
			asset.OriginalRef,
			"./" + asset.OriginalRef,
			"images/" + asset.Filename,
			"./images/" + asset.Filename,
		}
		for _, ref := range candidates {
			if ref != "" {
				markdown = strings.ReplaceAll(markdown, "("+ref+")", "("+asset.PublicURL+")")
				markdown = strings.ReplaceAll(markdown, `src="`+ref+`"`, `src="`+asset.PublicURL+`"`)
			}
		}
	}

	return markdown, assets, batchID, modelVersion, nil
}
