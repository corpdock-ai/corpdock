package drivers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/security"
	"github.com/google/uuid"
)

type imageGenResult struct {
	ImageBytes    []byte
	MimeType      string
	Ext           string
	RevisedPrompt string
}

var (
	reDataImageB64 = regexp.MustCompile(`data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)`)
	reMarkdownImg  = regexp.MustCompile(`!\[[^\]]*\]\((https?://[^\s)]+)\)`)
)

func truncateImageErr(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}

func sanitizeImageFilename(raw, fallbackExt string) string {
	name := filepath.Base(strings.TrimSpace(raw))
	name = strings.ReplaceAll(name, " ", "_")
	if name == "" || name == "." || name == "/" {
		name = "generated_" + uuid.NewString()[:8] + "." + fallbackExt
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	switch ext {
	case "png", "jpg", "jpeg", "webp":
		return name
	default:
		return strings.TrimSuffix(name, filepath.Ext(name)) + "." + fallbackExt
	}
}

func detectImageMimeAndExt(b []byte) (string, string) {
	if len(b) >= 8 && bytes.Equal(b[:8], []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}) {
		return "image/png", "png"
	}
	if len(b) >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
		return "image/jpeg", "jpg"
	}
	if len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP" {
		return "image/webp", "webp"
	}
	return "image/png", "png"
}

func callOpenAIImageGeneration(
	ctx context.Context,
	baseURL string,
	apiKey string,
	modelID string,
	prompt string,
	size string,
	client *http.Client,
) (*imageGenResult, error) {
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return nil, fmt.Errorf("生图接口地址不合法: %w", err)
	}
	if client == nil {
		client = &http.Client{Timeout: 95 * time.Second}
	}
	if strings.TrimSpace(size) == "" {
		size = "1024x1024"
	}

	endpoint := strings.TrimRight(strings.TrimSpace(baseURL), "/") + "/images/generations"
	reqPayload, _ := json.Marshal(map[string]any{
		"model":  modelID,
		"prompt": prompt,
		"n":      1,
		"size":   size,
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(reqPayload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(apiKey) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("调用生图接口失败: %w", err)
	}
	body, rErr := io.ReadAll(io.LimitReader(resp.Body, 40<<20))
	resp.Body.Close()
	if rErr != nil {
		return nil, fmt.Errorf("读取生图响应失败: %w", rErr)
	}

	if resp.StatusCode < 300 {
		var parsed struct {
			Data []struct {
				B64JSON       string `json:"b64_json"`
				URL           string `json:"url"`
				RevisedPrompt string `json:"revised_prompt"`
			} `json:"data"`
		}
		if json.Unmarshal(body, &parsed) == nil && len(parsed.Data) > 0 {
			item := parsed.Data[0]
			if strings.TrimSpace(item.B64JSON) != "" {
				raw, decErr := base64.StdEncoding.DecodeString(strings.TrimSpace(item.B64JSON))
				if decErr != nil {
					return nil, fmt.Errorf("解码 b64_json 图片失败: %w", decErr)
				}
				mt, ext := detectImageMimeAndExt(raw)
				return &imageGenResult{ImageBytes: raw, MimeType: mt, Ext: ext, RevisedPrompt: item.RevisedPrompt}, nil
			}
			if strings.TrimSpace(item.URL) != "" {
				imgBytes, dlErr := downloadGeneratedImage(ctx, strings.TrimSpace(item.URL), client)
				if dlErr != nil {
					return nil, dlErr
				}
				mt, ext := detectImageMimeAndExt(imgBytes)
				return &imageGenResult{ImageBytes: imgBytes, MimeType: mt, Ext: ext, RevisedPrompt: item.RevisedPrompt}, nil
			}
		}
		return nil, fmt.Errorf("生图接口返回成功但未包含图片数据: %s", truncateImageErr(string(body), 240))
	}

	// Graceful fallback: some OpenAI-compatible relays expose image models via /chat/completions
	chatEndpoint := strings.TrimRight(strings.TrimSpace(baseURL), "/") + "/chat/completions"
	chatPayload, _ := json.Marshal(map[string]any{
		"model": modelID,
		"messages": []map[string]string{
			{"role": "user", "content": prompt},
		},
	})
	creq, cerr := http.NewRequestWithContext(ctx, http.MethodPost, chatEndpoint, bytes.NewReader(chatPayload))
	if cerr == nil {
		creq.Header.Set("Content-Type", "application/json")
		if strings.TrimSpace(apiKey) != "" {
			creq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))
		}
		if cresp, cdoErr := client.Do(creq); cdoErr == nil {
			cbody, _ := io.ReadAll(io.LimitReader(cresp.Body, 40<<20))
			cresp.Body.Close()
			if cresp.StatusCode < 300 {
				var cparsed struct {
					Choices []struct {
						Message struct {
							Content string `json:"content"`
						} `json:"message"`
					} `json:"choices"`
				}
				if json.Unmarshal(cbody, &cparsed) == nil && len(cparsed.Choices) > 0 {
					content := cparsed.Choices[0].Message.Content
					if m := reDataImageB64.FindStringSubmatch(content); len(m) == 3 {
						if raw, decErr := base64.StdEncoding.DecodeString(m[2]); decErr == nil && len(raw) > 0 {
							mt, ext := detectImageMimeAndExt(raw)
							return &imageGenResult{ImageBytes: raw, MimeType: mt, Ext: ext}, nil
						}
					}
					if m := reMarkdownImg.FindStringSubmatch(content); len(m) == 2 {
						if imgBytes, dlErr := downloadGeneratedImage(ctx, m[1], client); dlErr == nil {
							mt, ext := detectImageMimeAndExt(imgBytes)
							return &imageGenResult{ImageBytes: imgBytes, MimeType: mt, Ext: ext}, nil
						}
					}
				}
			}
		}
	}

	return nil, fmt.Errorf("生图接口返回 HTTP %d: %s", resp.StatusCode, truncateImageErr(strings.TrimSpace(string(body)), 300))
}

func downloadGeneratedImage(ctx context.Context, imgURL string, client *http.Client) ([]byte, error) {
	if err := security.ValidateExternalURL(ctx, imgURL, true); err != nil {
		return nil, fmt.Errorf("生图结果 URL 不安全: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, imgURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("下载生成图片失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("下载生成图片返回 HTTP %d", resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 25<<20))
	if err != nil {
		return nil, err
	}
	if len(b) == 0 {
		return nil, fmt.Errorf("下载到的图片为空")
	}
	return b, nil
}

func (e *EinoAgentEngine) execGenerateImage(ctx context.Context, req core.RunRequest, ag loadedAgent, args map[string]any) (string, map[string]any) {
	prompt, _ := args["prompt"].(string)
	prompt = strings.TrimSpace(prompt)
	if prompt == "" {
		return "generate_image 需要提供非空的 prompt（画面描述提示词）", map[string]any{"ok": false}
	}
	size, _ := args["size"].(string)
	rawName, _ := args["filename"].(string)

	var modelRowID, modelName, baseURL, encKey, modelID string
	err := e.store.Pool.QueryRow(ctx, `
		SELECT id, name, base_url, COALESCE(api_key_encrypted,''), model_id
		FROM model_providers
		WHERE enabled = TRUE AND COALESCE(model_type, '') = 'image'
		ORDER BY is_default DESC, sort_order ASC, updated_at DESC
		LIMIT 1
	`).Scan(&modelRowID, &modelName, &baseURL, &encKey, &modelID)
	if err != nil {
		return "当前尚未配置可用的生图模型（model_type=image），请先在「模型管理」中添加如 gpt-image-2.6-flare 的生图模型。", map[string]any{"ok": false, "error": "no image model configured"}
	}

	apiKey := ""
	if e.vault != nil && encKey != "" {
		if dec, dErr := e.vault.Decrypt(encKey); dErr == nil {
			apiKey = dec
		}
	}

	started := time.Now()
	res, gErr := callOpenAIImageGeneration(ctx, baseURL, apiKey, modelID, prompt, size, nil)
	if gErr != nil {
		return fmt.Sprintf("生图失败（模型 %s）：%v", modelID, gErr), map[string]any{"ok": false, "model": modelID, "error": gErr.Error()}
	}

	fileName := sanitizeImageFilename(rawName, res.Ext)
	artID := "art-" + uuid.NewString()[:8]
	objKey := fmt.Sprintf("generated-images/%s/%s_%s", firstNonEmpty(req.SessionID, "global"), artID, fileName)
	storageProv := "local"
	publicURL := ""
	if e.objectStore != nil {
		if meta, putErr := e.objectStore.Put(ctx, objKey, bytes.NewReader(res.ImageBytes), int64(len(res.ImageBytes)), res.MimeType); putErr == nil {
			objKey = meta.Key
			storageProv = meta.Provider
			publicURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
		}
	}

	if req.SessionID != "" && e.store != nil {
		var agID any
		if ag.ID != "" {
			agID = ag.ID
		}
		_, _ = e.store.Pool.Exec(ctx, `
			INSERT INTO artifacts (id, session_id, agent_id, filename, rel_path, mime_type, size_bytes, object_key, storage_provider)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		`, artID, req.SessionID, agID, fileName, "outputs/"+fileName, res.MimeType, int64(len(res.ImageBytes)), objKey, storageProv)
	}

	latencyMs := time.Since(started).Milliseconds()
	var sb strings.Builder
	fmt.Fprintf(&sb, "已通过生图模型 **%s**（`%s`）成功生成图片并归档至对象存储（耗时 %dms，大小 %.1f KB）。\n\n", modelName, modelID, latencyMs, float64(len(res.ImageBytes))/1024.0)
	if publicURL != "" {
		fmt.Fprintf(&sb, "![%s](%s)\n\n", fileName, publicURL)
		fmt.Fprintf(&sb, "- **产物文件名**：`%s`（ID: `%s`）\n- **在线预览链接**：%s\n", fileName, artID, publicURL)
	}
	if strings.TrimSpace(res.RevisedPrompt) != "" {
		fmt.Fprintf(&sb, "- **优化后提示词**：%s\n", strings.TrimSpace(res.RevisedPrompt))
	}
	return sb.String(), map[string]any{
		"ok":          true,
		"artifact_id": artID,
		"filename":    fileName,
		"public_url":  publicURL,
		"object_key":  objKey,
		"model":       modelID,
		"size_bytes":  len(res.ImageBytes),
		"latency_ms":  latencyMs,
	}
}
