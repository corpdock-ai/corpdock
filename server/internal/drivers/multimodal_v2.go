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
			prompt = `你是企业知识库多模态解析引擎。请直接分析这张图片并返回严格 JSON（不要加 markdown 代码块，不要输出分析过程）：
{"caption":"用 1~3 句概括图片主题、图表结论、坐标趋势、画面核心主体或流程；若含品牌 Logo/头像、图标、界面截图或状态标识，须简要说明关键视觉特征（如 Logo/图标/图例配色、彩色或黑白状态、导航标签）；若原图含英文标注或属英文论文/手册插图，须同时保留关键英文原词与画面主体英文名词（如具体运动项目、物体、图例名、颜色英文词）以便中英双语检索命中","ocr_text":"忠实提取图中所有可见文字、数字与表格：若为表格/矩阵（如合规表、参数表、财报），必须逐行逐列完整输出每行名称及对应单元格符号/数值（如 X/O、化学元素 Pb/Hg/Cd、中英文双语名称），严禁省略或合并行；若为折线图/柱状图，必须写明横纵坐标标签、刻度数值（如 150k steps）、图例及关键拐点/峰值"}`
		}
	}

	compBytes, compMime := CompressImageForVision(imgBytes, normalizeVisionMime(mimeType))
	dataURI := fmt.Sprintf("data:%s;base64,%s", compMime, base64.StdEncoding.EncodeToString(compBytes))
	reqBody, _ := json.Marshal(map[string]any{
		"model":       modelID,
		"temperature": 0.1,
		"max_tokens":  4096,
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

	resp, err := (&http.Client{Timeout: 120 * time.Second}).Do(req)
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
	capText, ocrRes, ok := parseVLMJSONOutput(parsed.Choices[0].Message.Content, parsed.Choices[0].Message.ReasoningContent, pipeline)
	if !ok {
		// Retry once with a concise non-JSON prompt for thinking models that exhausted tokens before emitting JSON
		retryBody, _ := json.Marshal(map[string]any{
			"model":       modelID,
			"temperature": 0.1,
			"max_tokens":  2048,
			"messages": []map[string]any{{
				"role": "user",
				"content": []map[string]any{
					{"type": "text", "text": "请直接用2到3句简洁中文概括这张图片的核心内容、标题和关键数字，不要输出思考过程。"},
					{"type": "image_url", "image_url": map[string]string{"url": dataURI}},
				},
			}},
		})
		if rReq, rErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(retryBody)); rErr == nil {
			rReq.Header.Set("Content-Type", "application/json")
			rReq.Header.Set("Authorization", "Bearer "+apiKey)
			if rResp, dErr := (&http.Client{Timeout: 60 * time.Second}).Do(rReq); dErr == nil {
				rb, _ := io.ReadAll(io.LimitReader(rResp.Body, 1<<20))
				rResp.Body.Close()
				if rResp.StatusCode < 300 {
					var p2 struct {
						Choices []struct {
							Message struct {
								Content          string `json:"content"`
								ReasoningContent string `json:"reasoning_content"`
							} `json:"message"`
						} `json:"choices"`
					}
					if json.Unmarshal(rb, &p2) == nil && len(p2.Choices) > 0 {
						if c2, o2, ok2 := parseVLMJSONOutput(p2.Choices[0].Message.Content, p2.Choices[0].Message.ReasoningContent, "vlm_caption"); ok2 {
							return c2, o2, nil
						}
					}
				}
			}
		}
		return "", "", fmt.Errorf("empty VLM content")
	}
	return capText, ocrRes, nil
}

// extractJSONStringField resiliently recovers a JSON string field (e.g. "caption" or "ocr_text")
// even when the outer JSON object was truncated by max_tokens.
func extractJSONStringField(raw, field string) string {
	needle := `"` + field + `"`
	idx := strings.Index(raw, needle)
	if idx < 0 {
		return ""
	}
	rest := strings.TrimSpace(raw[idx+len(needle):])
	if !strings.HasPrefix(rest, ":") {
		return ""
	}
	rest = strings.TrimSpace(rest[1:])
	if !strings.HasPrefix(rest, `"`) {
		return ""
	}
	rest = rest[1:]
	var out strings.Builder
	escaped := false
	for i := 0; i < len(rest); i++ {
		ch := rest[i]
		if escaped {
			switch ch {
			case 'n':
				out.WriteByte('\n')
			case 't':
				out.WriteByte('\t')
			case 'r':
				out.WriteByte('\r')
			case '"', '\\', '/':
				out.WriteByte(ch)
			default:
				out.WriteByte(ch)
			}
			escaped = false
			continue
		}
		if ch == '\\' {
			escaped = true
			continue
		}
		if ch == '"' {
			break
		}
		out.WriteByte(ch)
	}
	return strings.TrimSpace(out.String())
}

func isRawCoTPromptEcho(s string) bool {
	low := strings.ToLower(strings.TrimSpace(s))
	return strings.HasPrefix(low, "we need") ||
		strings.HasPrefix(low, "the user") ||
		strings.HasPrefix(low, "user asks") ||
		strings.HasPrefix(low, "let's analyze") ||
		strings.HasPrefix(s, "我们需要分析图片") ||
		strings.HasPrefix(s, "用户要求")
}

func parseVLMJSONOutput(content, reasoningContent, pipeline string) (string, string, bool) {
	tryParse := func(text string) (string, string, bool) {
		cleaned := strings.TrimSpace(text)
		if cleaned == "" {
			return "", "", false
		}
		if strings.HasPrefix(cleaned, "```") {
			if nl := strings.Index(cleaned, "\n"); nl >= 0 {
				cleaned = cleaned[nl+1:]
			} else {
				cleaned = strings.TrimPrefix(cleaned, "```json")
				cleaned = strings.TrimPrefix(cleaned, "```")
			}
			cleaned = strings.TrimSuffix(strings.TrimSpace(cleaned), "```")
			cleaned = strings.TrimSpace(cleaned)
		}
		// Locate JSON object even if prefixed with brief prose
		jsonCandidate := cleaned
		if start := strings.Index(cleaned, "{"); start >= 0 {
			jsonCandidate = cleaned[start:]
		}
		var structured struct {
			Caption string `json:"caption"`
			OCRText string `json:"ocr_text"`
		}
		if strings.HasPrefix(jsonCandidate, "{") {
			if json.Unmarshal([]byte(jsonCandidate), &structured) == nil && (structured.Caption != "" || structured.OCRText != "") {
				return strings.TrimSpace(structured.Caption), strings.TrimSpace(structured.OCRText), true
			}
			// Resilient recovery for truncated JSON objects
			recCap := extractJSONStringField(jsonCandidate, "caption")
			recOCR := extractJSONStringField(jsonCandidate, "ocr_text")
			if recCap != "" || recOCR != "" {
				return recCap, recOCR, true
			}
		}
		if isRawCoTPromptEcho(cleaned) {
			return "", "", false
		}
		if strings.EqualFold(pipeline, "ocr_only") {
			return "", cleaned, true
		}
		return cleaned, "", true
	}

	if capText, ocrText, ok := tryParse(content); ok {
		return capText, ocrText, true
	}
	if capText, ocrText, ok := tryParse(reasoningContent); ok {
		return capText, ocrText, true
	}
	return "", "", false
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
