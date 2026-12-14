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
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// OpenAIMultimodalProcessor implements core.MultimodalProcessor using any OpenAI-compatible
// Vision (VLM) model for image understanding/OCR and Whisper-compatible ASR API for audio transcription.
type OpenAIMultimodalProcessor struct {
	Store *db.Store
	Vault *crypto.Vault
}

func NewOpenAIMultimodalProcessor(store *db.Store, vault *crypto.Vault) *OpenAIMultimodalProcessor {
	return &OpenAIMultimodalProcessor{Store: store, Vault: vault}
}

func (m *OpenAIMultimodalProcessor) Name() string {
	return "openai-compat-multimodal (VLM Caption+OCR & Whisper ASR)"
}

func (m *OpenAIMultimodalProcessor) resolveModel(ctx context.Context, explicitID string, wantTypes []string, requireVisionCap bool) (baseURL, apiKey, modelID string, err error) {
	if m.Store == nil {
		return "", "", "", fmt.Errorf("database store not configured")
	}
	if strings.TrimSpace(explicitID) != "" {
		var enc string
		qErr := m.Store.Pool.QueryRow(ctx,
			`SELECT base_url, api_key_encrypted, model_id FROM model_providers WHERE id=$1 AND enabled=TRUE`,
			strings.TrimSpace(explicitID)).Scan(&baseURL, &enc, &modelID)
		if qErr == nil {
			key, _ := m.Vault.Decrypt(enc)
			if key != "" {
				return baseURL, key, modelID, nil
			}
		}
	}
	// Fallback 1: look for enabled model with matching model_type & non-empty API key
	rows, qErr := m.Store.Pool.Query(ctx, `
		SELECT base_url, api_key_encrypted, model_id, COALESCE(model_type,'chat'), COALESCE(capabilities,'{}'::jsonb)
		FROM model_providers
		WHERE enabled=TRUE
		ORDER BY is_default DESC, sort_order ASC, created_at ASC
	`)
	if qErr != nil {
		return "", "", "", qErr
	}
	defer rows.Close()

	var fallbackBase, fallbackKey, fallbackModel string
	for rows.Next() {
		var bu, enc, mid, mt string
		var capsRaw json.RawMessage
		if rows.Scan(&bu, &enc, &mid, &mt, &capsRaw) != nil {
			continue
		}
		key, _ := m.Vault.Decrypt(enc)
		if strings.TrimSpace(key) == "" {
			continue
		}
		for _, wt := range wantTypes {
			if strings.EqualFold(mt, wt) {
				return bu, key, mid, nil
			}
		}
		if requireVisionCap && fallbackBase == "" {
			var caps struct {
				SupportsVision bool `json:"supports_vision"`
			}
			if json.Unmarshal(capsRaw, &caps) == nil && caps.SupportsVision {
				fallbackBase, fallbackKey, fallbackModel = bu, key, mid
			}
		}
	}
	if fallbackBase != "" {
		return fallbackBase, fallbackKey, fallbackModel, nil
	}
	return "", "", "", fmt.Errorf("未找到已配置 API Key 的可用多模态模型（请在「设置 → 模型管理」配置视觉 VLM 或语音 ASR 模型）")
}

// DescribeImage sends an image as base64 data URI to an OpenAI-compatible Vision model,
// modeled on WeKnora's RemoteAPIVLM + SmartOCR pipeline.
func (m *OpenAIMultimodalProcessor) DescribeImage(
	ctx context.Context,
	vlmModelID string,
	mimeType string,
	imgBytes []byte,
	pipeline string,
	customPrompt string,
) (caption string, ocrText string, err error) {
	if len(imgBytes) == 0 {
		return "", "", fmt.Errorf("empty image bytes")
	}
	if strings.TrimSpace(mimeType) == "" {
		mimeType = "image/png"
	}
	baseURL, apiKey, modelID, err := m.resolveModel(ctx, vlmModelID, []string{"vlm"}, true)
	if err != nil {
		return "", "", err
	}
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return "", "", err
	}

	prompt := strings.TrimSpace(customPrompt)
	if prompt == "" {
		switch strings.ToLower(strings.TrimSpace(pipeline)) {
		case "vlm_caption":
			prompt = "请用简洁准确的中文描述这张图片的核心内容、图表趋势或架构关系（80~200字），用于企业知识库语义检索。"
		case "ocr_only":
			prompt = "请严格逐字提取这张图片中出现的所有文字、表格数据和数字，保持原有结构，不要补充猜测。"
		default: // smart_vlm_ocr
			prompt = `你是企业知识库多模态解析引擎。请分析这张图片并返回严格 JSON（不要加 markdown 代码块）：
{"caption":"用 1~3 句中文概括图片主题、图表结论、流程或核心实体","ocr_text":"完整提取图片中清晰可见的关键文字、表头、数据与公式（无文字留空）"}`
		}
	}

	dataURI := fmt.Sprintf("data:%s;base64,%s", mimeType, base64.StdEncoding.EncodeToString(imgBytes))
	reqBody, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.1,
		"max_tokens":  2048,
		"messages": []map[string]any{{
			"role": "user",
			"content": []map[string]any{
				{"type": "text", "text": prompt},
				{"type": "image_url", "image_url": map[string]string{"url": dataURI}},
			},
		}},
	})

	endpoint := strings.TrimRight(baseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(reqBody))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := (&http.Client{Timeout: 90 * time.Second}).Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		return "", "", fmt.Errorf("VLM HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var parsed struct {
		Choices []struct {
			Message struct {
				Content          string `json:"content"`
				ReasoningContent string `json:"reasoning_content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(bodyBytes, &parsed); err != nil || len(parsed.Choices) == 0 {
		return "", "", fmt.Errorf("invalid VLM response")
	}
	raw := strings.TrimSpace(parsed.Choices[0].Message.Content)
	if raw == "" {
		raw = strings.TrimSpace(parsed.Choices[0].Message.ReasoningContent)
	}
	if raw == "" {
		return "", "", fmt.Errorf("empty VLM content")
	}

	// Parse structured JSON if smart_vlm_ocr returned JSON
	cleaned := strings.TrimSpace(raw)
	if strings.HasPrefix(cleaned, "```") {
		cleaned = strings.TrimPrefix(cleaned, "```json")
		cleaned = strings.TrimPrefix(cleaned, "```")
		cleaned = strings.TrimSuffix(cleaned, "```")
		cleaned = strings.TrimSpace(cleaned)
	}
	var structured struct {
		Caption string `json:"caption"`
		OCRText string `json:"ocr_text"`
	}
	if strings.HasPrefix(cleaned, "{") && json.Unmarshal([]byte(cleaned), &structured) == nil && (structured.Caption != "" || structured.OCRText != "") {
		return strings.TrimSpace(structured.Caption), strings.TrimSpace(structured.OCRText), nil
	}
	if strings.EqualFold(pipeline, "ocr_only") {
		return "", raw, nil
	}
	return raw, "", nil
}

// TranscribeAudio calls any OpenAI Whisper-compatible /audio/transcriptions endpoint
// (OpenAI Whisper, SiliconFlow SenseVoice/TeleSpeech, Groq Whisper, Faster-Whisper).
func (m *OpenAIMultimodalProcessor) TranscribeAudio(
	ctx context.Context,
	asrModelID string,
	filename string,
	audioBytes []byte,
	language string,
	prompt string,
) (string, error) {
	if len(audioBytes) == 0 {
		return "", fmt.Errorf("empty audio bytes")
	}
	baseURL, apiKey, modelID, err := m.resolveModel(ctx, asrModelID, []string{"audio"}, false)
	if err != nil {
		return "", err
	}
	if err := security.ValidateServiceEndpointURL(baseURL); err != nil {
		return "", err
	}

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filepath.Base(filename))
	if err != nil {
		return "", err
	}
	if _, err := fw.Write(audioBytes); err != nil {
		return "", err
	}
	_ = mw.WriteField("model", modelID)
	_ = mw.WriteField("response_format", "json")
	if strings.TrimSpace(language) != "" {
		_ = mw.WriteField("language", strings.TrimSpace(language))
	}
	if strings.TrimSpace(prompt) != "" {
		_ = mw.WriteField("prompt", strings.TrimSpace(prompt))
	}
	_ = mw.Close()

	endpoint := strings.TrimRight(baseURL, "/") + "/audio/transcriptions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &buf)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := (&http.Client{Timeout: 180 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("ASR HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out struct {
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &out) == nil && strings.TrimSpace(out.Text) != "" {
		return strings.TrimSpace(out.Text), nil
	}
	return strings.TrimSpace(string(raw)), nil
}
