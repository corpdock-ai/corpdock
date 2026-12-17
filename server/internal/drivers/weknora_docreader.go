package drivers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/docreaderpb"
	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
)

// DocReaderInfo summarizes live WeKnora DocReader gRPC service diagnostics.
type DocReaderInfo struct {
	OK        bool                  `json:"ok"`
	Endpoint  string                `json:"endpoint"`
	Version   string                `json:"version,omitempty"`
	CommitID  string                `json:"commit_id,omitempty"`
	Engines   []DocReaderEngineItem `json:"engines,omitempty"`
	LatencyMs int64                 `json:"latency_ms"`
	Error     string                `json:"error,omitempty"`
}

type DocReaderEngineItem struct {
	Name              string   `json:"name"`
	Description       string   `json:"description"`
	FileTypes         []string `json:"file_types"`
	Available         bool     `json:"available"`
	UnavailableReason string   `json:"unavailable_reason,omitempty"`
}

// ParserEngineRule binds file extensions inside a KB to a preferred parser engine.
type ParserEngineRule struct {
	Group      string   `json:"group"`
	Extensions []string `json:"extensions"`
	Engine     string   `json:"engine"`
}

// ParserEngineOverrides stores server-wide engine configuration overrides (secrets encrypted at rest).
type ParserEngineOverrides struct {
	BuiltinAddr                string `json:"builtin_addr"`
	MinerUEndpoint             string `json:"mineru_endpoint"`
	MinerUAPIKeyEncrypted      string `json:"mineru_api_key_encrypted,omitempty"`
	MinerUCloudAPIKeyEncrypted string `json:"mineru_cloud_api_key_encrypted,omitempty"`
	PaddleOCRVLEndpoint        string `json:"paddleocr_vl_endpoint"`
	PaddleOCRVLModel           string `json:"paddleocr_vl_model"`
	PaddleOCRVLCloudAPIKeyEnc  string `json:"paddleocr_vl_cloud_api_key_encrypted,omitempty"`
	OpenDataLoaderEnabled      bool   `json:"opendataloader_enabled"`
}

// ParserCatalogItem matches WeKnora's 2-column Parser Engine status & configuration card grid.
type ParserCatalogItem struct {
	ID                string   `json:"id"`
	Badge             string   `json:"badge"`
	BadgeColor        string   `json:"badge_color"`
	DisplayName       string   `json:"display_name"`
	Description       string   `json:"description"`
	FileTypes         []string `json:"file_types"`
	Available         bool     `json:"available"`
	UnavailableReason string   `json:"unavailable_reason,omitempty"`
	Configurable      bool     `json:"configurable"`
	ConfigFields      []string `json:"config_fields,omitempty"`
}

// DocParseOptions carries per-KB engine rules & multimodal hints into rich document parsing.
type DocParseOptions struct {
	Rules        []ParserEngineRule
	ForcedEngine string
	EnableVLM    bool
	VLMPipeline  string
	VLMModelID   string
	VLMPrompt    string
	MaxImages    int
	EnableASR    bool
	ASRModelID   string
	ASRLanguage  string
	ASRPrompt    string
}

// ParseTrace records transparent channel diagnostics for every parsed document
// (which engine was requested, which engine actually succeeded, and why any fallback happened).
type ParseTrace struct {
	RequestedEngine string `json:"requested_engine,omitempty"`
	ActualEngine    string `json:"actual_engine,omitempty"`
	Fallback        bool   `json:"fallback,omitempty"`
	FallbackFrom    string `json:"fallback_from,omitempty"`
	FallbackReason  string `json:"fallback_reason,omitempty"`
	DurationMs      int64  `json:"duration_ms,omitempty"`
	ModelVersion    string `json:"model_version,omitempty"`
	BatchID         string `json:"batch_id,omitempty"`
}

// ParseRichResult returns Markdown + every extracted/uploaded image asset (archived in ObjectStore).
type ParseRichResult struct {
	Markdown   string                  `json:"markdown"`
	EngineUsed string                  `json:"engine_used"`
	Trace      ParseTrace              `json:"trace"`
	Images     []core.ParsedImageAsset `json:"images,omitempty"`
}

// WeKnoraDocReaderParser implements core.DocParser using Tencent's MIT-licensed
// standalone WeKnora DocReader gRPC microservice (wechatopenai/weknora-docreader).
// It streams parsed Markdown + extracted images via ReadStream, archives images
// into CorpDock's active ObjectStore (RustFS / Aliyun OSS / Tencent COS / AWS S3),
// supports native MinerU Cloud v4 parsing with explicit fallback diagnostics,
// and optionally runs VLM caption+OCR / Audio ASR enrichment.
type WeKnoraDocReaderParser struct {
	DefaultAddr           string
	AuthToken             string
	Store                 *db.Store
	Vault                 *crypto.Vault
	ObjectStore           core.ObjectStore
	Multimodal            core.MultimodalProcessor
	MinerUCloudBaseURL    string
	MinerUHTTPClient      *http.Client
	MinerUPollInterval    time.Duration
	PaddleOCRCloudURL     string
	PaddleOCRHTTPClient   *http.Client
	PaddleOCRPollInterval time.Duration
}

func NewWeKnoraDocReaderParser(addr, authToken string, store *db.Store, objStore core.ObjectStore) *WeKnoraDocReaderParser {
	if strings.TrimSpace(addr) == "" {
		addr = "docreader:50051"
	}
	return &WeKnoraDocReaderParser{
		DefaultAddr: strings.TrimSpace(addr),
		AuthToken:   strings.TrimSpace(authToken),
		Store:       store,
		ObjectStore: objStore,
	}
}

func (w *WeKnoraDocReaderParser) WithVault(v *crypto.Vault) *WeKnoraDocReaderParser {
	w.Vault = v
	return w
}

func (w *WeKnoraDocReaderParser) WithMultimodal(m core.MultimodalProcessor) *WeKnoraDocReaderParser {
	w.Multimodal = m
	return w
}

func (w *WeKnoraDocReaderParser) Name() string {
	return fmt.Sprintf("docreader-grpc (gRPC %s)", w.resolveAddr(context.Background()))
}

func (w *WeKnoraDocReaderParser) LoadOverrides(ctx context.Context) ParserEngineOverrides {
	ov := ParserEngineOverrides{
		BuiltinAddr:           w.DefaultAddr,
		OpenDataLoaderEnabled: true,
	}
	if w.Store == nil {
		return ov
	}
	var raw json.RawMessage
	if err := w.Store.Pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key='parser_engine_overrides'`).Scan(&raw); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &ov)
	}
	if strings.TrimSpace(ov.BuiltinAddr) == "" {
		ov.BuiltinAddr = w.DefaultAddr
	}
	return ov
}

func (w *WeKnoraDocReaderParser) resolveConfig(ctx context.Context) (active, endpoint string) {
	active = "weknora-docreader"
	ov := w.LoadOverrides(ctx)
	endpoint = ov.BuiltinAddr
	if w.Store != nil {
		var raw json.RawMessage
		if err := w.Store.Pool.QueryRow(ctx, `SELECT value->'doc_parser' FROM system_settings WHERE key='pluggable_modules'`).Scan(&raw); err == nil && len(raw) > 0 {
			var dp struct {
				Active   string `json:"active"`
				Endpoint string `json:"endpoint"`
			}
			if json.Unmarshal(raw, &dp) == nil {
				if strings.TrimSpace(dp.Active) != "" {
					active = strings.TrimSpace(dp.Active)
				}
				if strings.TrimSpace(dp.Endpoint) != "" {
					endpoint = strings.TrimSpace(dp.Endpoint)
				}
			}
		}
	}
	return active, endpoint
}

func (w *WeKnoraDocReaderParser) resolveAddr(ctx context.Context) string {
	_, ep := w.resolveConfig(ctx)
	return normalizeGRPCAddr(ep)
}

func normalizeGRPCAddr(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "grpc://")
	s = strings.TrimPrefix(s, "http://")
	s = strings.TrimPrefix(s, "https://")
	return strings.TrimRight(s, "/")
}

func (w *WeKnoraDocReaderParser) authContext(ctx context.Context, tokenOverride string) context.Context {
	tok := strings.TrimSpace(tokenOverride)
	if tok == "" {
		tok = w.AuthToken
	}
	if tok == "" {
		return ctx
	}
	return metadata.NewOutgoingContext(ctx, metadata.Pairs("authorization", "Bearer "+tok))
}

func dialDocReader(addr string) (*grpc.ClientConn, error) {
	return grpc.NewClient(
		normalizeGRPCAddr(addr),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithDefaultCallOptions(
			grpc.MaxCallRecvMsgSize(128<<20),
			grpc.MaxCallSendMsgSize(64<<20),
		),
	)
}

func (w *WeKnoraDocReaderParser) buildOverridesMap(ctx context.Context) map[string]string {
	ov := w.LoadOverrides(ctx)
	out := map[string]string{}
	if ov.MinerUEndpoint != "" {
		out["mineru_endpoint"] = ov.MinerUEndpoint
	}
	if w.Vault != nil && ov.MinerUAPIKeyEncrypted != "" {
		if dec, err := w.Vault.Decrypt(ov.MinerUAPIKeyEncrypted); err == nil && dec != "" {
			out["mineru_api_key"] = dec
		}
	}
	if w.Vault != nil && ov.MinerUCloudAPIKeyEncrypted != "" {
		if dec, err := w.Vault.Decrypt(ov.MinerUCloudAPIKeyEncrypted); err == nil && dec != "" {
			out["mineru_cloud_api_key"] = dec
		}
	}
	if ov.PaddleOCRVLEndpoint != "" {
		out["paddleocr_vl_url"] = ov.PaddleOCRVLEndpoint
	}
	if ov.PaddleOCRVLModel != "" {
		out["paddleocr_vl_model"] = ov.PaddleOCRVLModel
	}
	if w.Vault != nil && ov.PaddleOCRVLCloudAPIKeyEnc != "" {
		if dec, err := w.Vault.Decrypt(ov.PaddleOCRVLCloudAPIKeyEnc); err == nil && dec != "" {
			out["paddleocr_vl_cloud_api_key"] = dec
		}
	}
	return out
}

func pickEngineForExt(ext string, opts DocParseOptions) string {
	if strings.TrimSpace(opts.ForcedEngine) != "" {
		return strings.TrimSpace(opts.ForcedEngine)
	}
	ext = strings.ToLower(strings.TrimPrefix(ext, "."))
	for _, r := range opts.Rules {
		for _, candidate := range r.Extensions {
			if strings.EqualFold(strings.TrimPrefix(candidate, "."), ext) && strings.TrimSpace(r.Engine) != "" {
				return strings.TrimSpace(r.Engine)
			}
		}
	}
	switch ext {
	case "md", "markdown", "txt", "csv", "json", "yaml", "yml", "log", "go", "py", "ts", "tsx", "js", "sql":
		return "simple"
	default:
		return "builtin"
	}
}

func isImageExt(ext string) bool {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "png", "jpg", "jpeg", "webp", "gif", "bmp", "tiff":
		return true
	}
	return false
}

func isAudioExt(ext string) bool {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "mp3", "wav", "m4a", "flac", "ogg", "webm":
		return true
	}
	return false
}

func mimeForExt(ext string) string {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "jpg", "jpeg":
		return "image/jpeg"
	case "webp":
		return "image/webp"
	case "gif":
		return "image/gif"
	case "bmp":
		return "image/bmp"
	case "tiff":
		return "image/tiff"
	default:
		return "image/png"
	}
}

// ParseToMarkdown implements core.DocParser cleanly using default options.
func (w *WeKnoraDocReaderParser) ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error) {
	res, err := w.ParseRich(ctx, filename, content, DocParseOptions{})
	if err != nil {
		return "", err
	}
	return res.Markdown, nil
}

// ParseRich executes full multi-engine parsing + RustFS image archiving + optional VLM image captioning/OCR + Audio ASR.
func (w *WeKnoraDocReaderParser) ParseRich(ctx context.Context, filename string, content io.Reader, opts DocParseOptions) (*ParseRichResult, error) {
	started := time.Now()
	data, err := io.ReadAll(io.LimitReader(content, 50<<20))
	if err != nil {
		return nil, fmt.Errorf("read upload bytes: %w", err)
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(filename)), ".")
	if ext == "" {
		ext = "txt"
	}
	selectedEngine := pickEngineForExt(ext, opts)

	// 1. Audio files -> OpenAI-compatible ASR (Whisper / SenseVoice)
	if isAudioExt(ext) {
		if w.Multimodal != nil && opts.EnableASR {
			transcript, aErr := w.Multimodal.TranscribeAudio(ctx, opts.ASRModelID, filename, data, opts.ASRLanguage, opts.ASRPrompt)
			if aErr == nil && strings.TrimSpace(transcript) != "" {
				md := fmt.Sprintf("# 音频转写：%s\n\n%s\n", filepath.Base(filename), transcript)
				return &ParseRichResult{
					Markdown:   md,
					EngineUsed: "asr-whisper",
					Trace: ParseTrace{
						RequestedEngine: "asr-whisper",
						ActualEngine:    "asr-whisper",
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
			if aErr != nil {
				return nil, fmt.Errorf("音频转写失败: %w", aErr)
			}
		}
		return nil, fmt.Errorf("当前知识库尚未启用「音频处理」或未配置语音 ASR 模型，请在知识库设置中开启")
	}

	// 2. Standalone image uploads -> Archive in RustFS + VLM Caption/OCR (or DocReader OCR)
	// Skip into multi-engine routing when user explicitly selected mineru_cloud or paddleocr_vl_cloud for images.
	if isImageExt(ext) && selectedEngine != "mineru_cloud" && selectedEngine != "paddleocr_vl_cloud" {
		batchID := uuid.NewString()[:8]
		mt := mimeForExt(ext)
		imgAsset := core.ParsedImageAsset{
			Filename: filepath.Base(filename),
			MimeType: mt,
			Data:     data,
		}
		if w.ObjectStore != nil {
			objKey := fmt.Sprintf("kb-images/%s/%s", batchID, filepath.Base(filename))
			if meta, putErr := w.ObjectStore.Put(ctx, objKey, bytes.NewReader(data), int64(len(data)), mt); putErr == nil {
				imgAsset.ObjectKey = meta.Key
				imgAsset.PublicURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
			}
		}
		var sections []string
		sections = append(sections, fmt.Sprintf("# 图片文档：%s", filepath.Base(filename)))
		if imgAsset.PublicURL != "" {
			sections = append(sections, fmt.Sprintf("![%s](%s)", filepath.Base(filename), imgAsset.PublicURL))
		}
		engineUsed := "simple-image"
		var fallback bool
		var fallbackFrom, fallbackReason string
		if opts.EnableVLM && w.Multimodal != nil {
			capText, ocrText, vErr := w.Multimodal.DescribeImage(ctx, opts.VLMModelID, mt, data, opts.VLMPipeline, opts.VLMPrompt)
			if vErr == nil {
				imgAsset.Caption = capText
				imgAsset.OCRText = ocrText
				engineUsed = "vlm-" + firstNonEmpty(opts.VLMPipeline, "smart_vlm_ocr")
				if capText != "" {
					sections = append(sections, "## 视觉语义理解\n"+capText)
				}
				if ocrText != "" {
					sections = append(sections, "## 图片文字提取 (OCR)\n"+ocrText)
				}
			} else {
				fallback = true
				fallbackFrom = "vlm"
				fallbackReason = vErr.Error()
			}
		}
		// If VLM wasn't enabled or failed, try DocReader built-in OCR as graceful fallback
		if imgAsset.Caption == "" && imgAsset.OCRText == "" {
			if md, _, _, gErr := w.parseViaGRPC(ctx, w.resolveAddr(ctx), filename, ext, data, "builtin"); gErr == nil && strings.TrimSpace(md) != "" {
				imgAsset.OCRText = strings.TrimSpace(md)
				sections = append(sections, "## DocReader OCR 提取\n"+strings.TrimSpace(md))
				engineUsed = "weknora-docreader:builtin"
			} else {
				sections = append(sections, "（已归档原图；在知识库「图像处理」中配置视觉 VLM 模型可自动提取图表与文字内容）")
			}
		}
		return &ParseRichResult{
			Markdown:   strings.Join(sections, "\n\n"),
			EngineUsed: engineUsed,
			Trace: ParseTrace{
				RequestedEngine: firstNonEmpty(fallbackFrom, engineUsed),
				ActualEngine:    engineUsed,
				Fallback:        fallback,
				FallbackFrom:    fallbackFrom,
				FallbackReason:  fallbackReason,
				DurationMs:      time.Since(started).Milliseconds(),
			},
			Images: []core.ParsedImageAsset{imgAsset},
		}, nil
	}

	// 3. Pick engine by per-KB rules
	if selectedEngine == "simple" {
		switch ext {
		case "md", "markdown", "txt", "json", "yaml", "yml", "log", "go", "py", "ts", "tsx", "js", "sql":
			return &ParseRichResult{
				Markdown:   DecodeTextBytesToUTF8(data),
				EngineUsed: "simple",
				Trace: ParseTrace{
					RequestedEngine: "simple",
					ActualEngine:    "simple",
					DurationMs:      time.Since(started).Milliseconds(),
				},
			}, nil
		case "csv", "tsv":
			if csvMD, ok := ParseCSVToMarkdown(data); ok {
				return &ParseRichResult{
					Markdown:   csvMD,
					EngineUsed: "corpdock:csv-table",
					Trace: ParseTrace{
						RequestedEngine: "simple",
						ActualEngine:    "corpdock:csv-table",
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
			return &ParseRichResult{
				Markdown:   DecodeTextBytesToUTF8(data),
				EngineUsed: "simple",
				Trace: ParseTrace{
					RequestedEngine: "simple",
					ActualEngine:    "simple",
					DurationMs:      time.Since(started).Milliseconds(),
				},
			}, nil
		case "html", "htm":
			_, htmlMD := CleanHTMLToMarkdown(DecodeTextBytesToUTF8(data))
			return &ParseRichResult{
				Markdown:   htmlMD,
				EngineUsed: "corpdock:html-markdown",
				Trace: ParseTrace{
					RequestedEngine: "simple",
					ActualEngine:    "corpdock:html-markdown",
					DurationMs:      time.Since(started).Milliseconds(),
				},
			}, nil
		case "epub":
			if epubMD, ok := ParseEPUBToMarkdown(data); ok {
				return &ParseRichResult{
					Markdown:   epubMD,
					EngineUsed: "corpdock:epub-reader",
					Trace: ParseTrace{
						RequestedEngine: "simple",
						ActualEngine:    "corpdock:epub-reader",
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
		case "mhtml", "mht":
			if mhMD, ok := ParseMHTMLToMarkdown(data); ok {
				return &ParseRichResult{
					Markdown:   mhMD,
					EngineUsed: "corpdock:mhtml-archive",
					Trace: ParseTrace{
						RequestedEngine: "simple",
						ActualEngine:    "corpdock:mhtml-archive",
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
		case "eml":
			if emlMD, ok := ParseEMLToMarkdown(data); ok {
				return &ParseRichResult{
					Markdown:   emlMD,
					EngineUsed: "corpdock:eml-email",
					Trace: ParseTrace{
						RequestedEngine: "simple",
						ActualEngine:    "corpdock:eml-email",
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
		}
		selectedEngine = "builtin"
	}

	active, rawEndpoint := w.resolveConfig(ctx)
	if (active == "mineru" || active == "docling") && (strings.HasPrefix(rawEndpoint, "http://") || strings.HasPrefix(rawEndpoint, "https://")) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, rawEndpoint, bytes.NewReader(data))
		if err == nil {
			req.Header.Set("X-Filename", filename)
			if resp, err := multimodalHTTPClient.Do(req); err == nil {
				defer resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					if b, rErr := io.ReadAll(io.LimitReader(resp.Body, 32<<20)); rErr == nil && strings.TrimSpace(string(b)) != "" {
						return &ParseRichResult{
							Markdown:   string(b),
							EngineUsed: active,
							Trace: ParseTrace{
								RequestedEngine: active,
								ActualEngine:    active,
								DurationMs:      time.Since(started).Milliseconds(),
							},
						}, nil
					}
				}
			}
		}
	}

	addr := normalizeGRPCAddr(rawEndpoint)
	var md string
	var images []core.ParsedImageAsset
	var grpcMeta map[string]string
	var engineUsed string
	trace := ParseTrace{
		RequestedEngine: selectedEngine,
	}

	// 3a. Battle-tested open-source structured parsers (excelize/v2 for .xlsx, html-to-markdown/v2 for .html/.htm, native .xmind outline)
	isDefaultEngine := selectedEngine == "" || selectedEngine == "builtin" || selectedEngine == "weknora-docreader" || selectedEngine == "anydoc"
	if isDefaultEngine {
		switch ext {
		case "xlsx":
			if xlsxMD, ok := ParseXLSXToMarkdown(data); ok {
				md = xlsxMD
				engineUsed = "corpdock:xlsx-excelize"
				trace.ActualEngine = "corpdock:xlsx-excelize"
			}
		case "xmind":
			if xmMD, ok := ParseXMindToMarkdown(data); ok {
				md = xmMD
				engineUsed = "corpdock:xmind-outline"
				trace.ActualEngine = "corpdock:xmind-outline"
			}
		case "csv", "tsv":
			if csvMD, ok := ParseCSVToMarkdown(data); ok {
				md = csvMD
				engineUsed = "corpdock:csv-table"
				trace.ActualEngine = "corpdock:csv-table"
			}
		case "epub":
			if epubMD, ok := ParseEPUBToMarkdown(data); ok {
				md = epubMD
				engineUsed = "corpdock:epub-reader"
				trace.ActualEngine = "corpdock:epub-reader"
			}
		case "mhtml", "mht":
			if mhMD, ok := ParseMHTMLToMarkdown(data); ok {
				md = mhMD
				engineUsed = "corpdock:mhtml-archive"
				trace.ActualEngine = "corpdock:mhtml-archive"
			}
		case "eml":
			if emlMD, ok := ParseEMLToMarkdown(data); ok {
				md = emlMD
				engineUsed = "corpdock:eml-email"
				trace.ActualEngine = "corpdock:eml-email"
			}
		case "html", "htm":
			if decoded := DecodeTextBytesToUTF8(data); strings.TrimSpace(decoded) != "" {
				if _, htmlMD := CleanHTMLToMarkdown(decoded); strings.TrimSpace(htmlMD) != "" {
					md = htmlMD
					engineUsed = "corpdock:html-markdown"
					trace.ActualEngine = "corpdock:html-markdown"
				}
			}
		}
	}

	// 3b. Native MinerU Cloud v4 integration (pre-signed OSS upload -> poll -> ZIP extract)
	if md != "" {
		// Already parsed by native structured parser above
	} else if selectedEngine == "mineru_cloud" {
		overrides := w.buildOverridesMap(ctx)
		mMD, mImgs, batchID, modelVer, mErr := w.parseViaMinerUCloud(ctx, overrides["mineru_cloud_api_key"], filename, ext, data)
		if mErr == nil {
			md = mMD
			images = mImgs
			engineUsed = "mineru_cloud"
			trace.ActualEngine = "mineru_cloud"
			trace.ModelVersion = modelVer
			trace.BatchID = batchID
			log.Printf("[docreader] mineru_cloud parsed %s ok (batch=%s, model=%s, chars=%d, images=%d, ms=%d)",
				filename, batchID, modelVer, len([]rune(md)), len(images), time.Since(started).Milliseconds())
		} else {
			log.Printf("[docreader] mineru_cloud failed for %s: %v; falling back to builtin", filename, mErr)
			fbMD, fbImgs, fbMeta, fbErr := w.parseViaGRPC(ctx, addr, filename, ext, data, "builtin")
			if fbErr != nil {
				return nil, fmt.Errorf("MinerU Cloud 解析失败 (%v)，且回退内置解析也失败 (%w)", mErr, fbErr)
			}
			md = fbMD
			images = fbImgs
			grpcMeta = fbMeta
			engineUsed = "weknora-docreader:builtin (fallback<-mineru_cloud)"
			trace.ActualEngine = "weknora-docreader:builtin"
			trace.Fallback = true
			trace.FallbackFrom = "mineru_cloud"
			trace.FallbackReason = mErr.Error()
			trace.BatchID = batchID
			trace.ModelVersion = modelVer
		}
	} else if selectedEngine == "paddleocr_vl_cloud" {
		// 3b. Native Baidu AI Studio PaddleOCR-VL Cloud integration (async jobs API / sync layout-parsing)
		overrides := w.buildOverridesMap(ctx)
		pMD, pImgs, jobID, modelVer, pErr := w.parseViaPaddleOCRVLCloud(
			ctx,
			overrides["paddleocr_vl_cloud_api_key"],
			overrides["paddleocr_vl_model"],
			filename,
			ext,
			data,
		)
		if pErr == nil {
			md = pMD
			images = pImgs
			engineUsed = "paddleocr_vl_cloud"
			trace.ActualEngine = "paddleocr_vl_cloud"
			trace.ModelVersion = modelVer
			trace.BatchID = jobID
			log.Printf("[docreader] paddleocr_vl_cloud parsed %s ok (job=%s, model=%s, chars=%d, images=%d, ms=%d)",
				filename, jobID, modelVer, len([]rune(md)), len(images), time.Since(started).Milliseconds())
		} else {
			log.Printf("[docreader] paddleocr_vl_cloud failed for %s: %v; falling back to builtin", filename, pErr)
			fbMD, fbImgs, fbMeta, fbErr := w.parseViaGRPC(ctx, addr, filename, ext, data, "builtin")
			if fbErr != nil {
				return nil, fmt.Errorf("PaddleOCR-VL Cloud 解析失败 (%v)，且回退内置解析也失败 (%w)", pErr, fbErr)
			}
			md = fbMD
			images = fbImgs
			grpcMeta = fbMeta
			engineUsed = "weknora-docreader:builtin (fallback<-paddleocr_vl_cloud)"
			trace.ActualEngine = "weknora-docreader:builtin"
			trace.Fallback = true
			trace.FallbackFrom = "paddleocr_vl_cloud"
			trace.FallbackReason = pErr.Error()
			trace.BatchID = jobID
			trace.ModelVersion = modelVer
		}
	} else {
		grpcEngine := selectedEngine
		if grpcEngine == "" || grpcEngine == "weknora-docreader" || grpcEngine == "anydoc" {
			grpcEngine = "builtin"
		}
		trace.RequestedEngine = grpcEngine
		overrides := w.buildOverridesMap(ctx)
		// Guard against silent Python-side fallback when self-hosted MinerU / PaddleOCR-VL endpoints are unconfigured
		if grpcEngine == "mineru" && strings.TrimSpace(overrides["mineru_endpoint"]) == "" {
			trace.Fallback = true
			trace.FallbackFrom = "mineru"
			trace.FallbackReason = "未配置自建 MinerU 服务地址 (mineru_endpoint)，已自动回退内置引擎"
			grpcEngine = "builtin"
		} else if grpcEngine == "paddleocr_vl" && strings.TrimSpace(overrides["paddleocr_vl_url"]) == "" {
			trace.Fallback = true
			trace.FallbackFrom = "paddleocr_vl"
			trace.FallbackReason = "未配置自建 PaddleOCR-VL 服务地址 (paddleocr_vl_url)，已自动回退内置引擎"
			grpcEngine = "builtin"
		}
		var grpcErr error
		md, images, grpcMeta, grpcErr = w.parseViaGRPC(ctx, addr, filename, ext, data, grpcEngine)
		if grpcErr != nil {
			// Graceful fallback to builtin if a specialized engine (e.g. opendataloader / mineru / paddleocr_vl) failed
			if grpcEngine != "builtin" {
				log.Printf("[docreader] engine %s failed for %s: %v; falling back to builtin", grpcEngine, filename, grpcErr)
				if fbMD, fbImgs, fbMeta, fbErr := w.parseViaGRPC(ctx, addr, filename, ext, data, "builtin"); fbErr == nil {
					md, images, grpcMeta = fbMD, fbImgs, fbMeta
					engineUsed = fmt.Sprintf("weknora-docreader:builtin (fallback<-%s)", grpcEngine)
					trace.ActualEngine = "weknora-docreader:builtin"
					trace.Fallback = true
					trace.FallbackFrom = grpcEngine
					trace.FallbackReason = grpcErr.Error()
					grpcErr = nil
				}
			}
		} else {
			if trace.Fallback && trace.FallbackFrom != "" {
				engineUsed = fmt.Sprintf("weknora-docreader:%s (fallback<-%s)", grpcEngine, trace.FallbackFrom)
				trace.ActualEngine = fmt.Sprintf("weknora-docreader:%s", grpcEngine)
			} else {
				engineUsed = fmt.Sprintf("weknora-docreader:%s", grpcEngine)
				trace.ActualEngine = engineUsed
			}
		}
		if grpcErr != nil {
			// Resilient pure-Go fallbacks when gRPC docreader rejects non-standard OOXML or is unreachable in unit tests
			switch ext {
			case "pptx":
				if pptMD, ok := ParsePPTXToMarkdown(data); ok {
					return &ParseRichResult{
						Markdown:   pptMD,
						EngineUsed: fmt.Sprintf("corpdock:pptx-ooxml (fallback<-%s)", grpcEngine),
						Trace: ParseTrace{
							RequestedEngine: grpcEngine,
							ActualEngine:    "corpdock:pptx-ooxml",
							Fallback:        true,
							FallbackFrom:    grpcEngine,
							FallbackReason:  grpcErr.Error(),
							DurationMs:      time.Since(started).Milliseconds(),
						},
					}, nil
				}
			case "md", "markdown", "txt", "csv", "json", "yaml", "yml", "log", "go", "py", "ts", "tsx", "js", "sql":
				return &ParseRichResult{
					Markdown:   string(data),
					EngineUsed: "simple-fallback",
					Trace: ParseTrace{
						RequestedEngine: grpcEngine,
						ActualEngine:    "simple-fallback",
						Fallback:        true,
						FallbackFrom:    grpcEngine,
						FallbackReason:  grpcErr.Error(),
						DurationMs:      time.Since(started).Milliseconds(),
					},
				}, nil
			}
			return nil, fmt.Errorf("WeKnora DocReader (%s, engine=%s) 解析 %s 失败: %w", addr, grpcEngine, filename, grpcErr)
		}
	}

	// 3.5 Normalize HTML tables (MinerU/PaddleOCR rowspan/colspan), over-escaped intra-word underscores, and PDF noise
	md = ConvertHTMLTablesToMarkdown(md)
	md = UnescapeIntrawordMarkdownUnderscores(md)
	md = SanitizeExtractedPDFMarkdown(md)
	// 3.6 Filter tiny (<1.5KB) decorative solid-color PDF/DOCX spacer strips before VLM & Gallery indexing
	images = FilterTinyDecorativeImages(images)

	// 4. Optional VLM Multimodal enrichment for embedded PDF/DOCX/PPTX images!
	// For scanned or image-dominated slide PDFs (where selectable text is near-zero and page images ARE the content),
	// dynamically raise the VLM/OCR page cap up to 48 pages with 6-way concurrency and faithful full-page transcription.
	if opts.EnableVLM && w.Multimodal != nil && len(images) > 0 {
		limit := opts.MaxImages
		if limit <= 0 {
			limit = 32
		}
		vlmConc := 3
		vlmPrompt := opts.VLMPrompt
		isImageDominated := detectImageDominatedDocument(md, images, grpcMeta)
		if isImageDominated {
			if limit < 48 {
				limit = 48
			}
			vlmConc = 3
			if strings.TrimSpace(vlmPrompt) == "" {
				vlmPrompt = "这是扫描文档、演示文稿或整页图表图像。请忠实完整地提取该页全部可见文字：保留标题、子标题、正文要点、引文出处（如杂志/机构名）及关键专有名词；若含表格/矩阵（如合规清单、参数表、财报），必须逐行逐列完整输出每一行名称及单元格符号/数值（保留 X/O、化学符号 Pb/Hg/Cd 及中英文双语名称）；若含折线图/柱状图，须写明横纵坐标轴标签、刻度数值及图例；若含品牌 Logo/头像、图标或界面截图，请用简短括号补充关键视觉特征（如 Logo/图标/图例配色、彩色或黑白状态、导航标签），严禁编造或遗漏关键数据。"
			}
			log.Printf("[docreader] image-dominated/scanned PDF detected for %s (images=%d): raising VLM page budget to %d (conc=%d)", filename, len(images), limit, vlmConc)
		}
		// Bound VLM enrichment so stalled upstream vision calls never abort an entire multi-page PDF ingest,
		// while giving paced 3-way concurrency + 1 automatic retry enough budget to complete slide decks reliably.
		vlmPhaseBudget := 180 * time.Second
		if isImageDominated {
			vlmPhaseBudget = 270 * time.Second
		}
		vlmCtx, vlmCancel := context.WithTimeout(ctx, vlmPhaseBudget)
		defer vlmCancel()

		selectedIdxs := selectTopImagesForVLM(md, images, limit)
		type vlmRes struct {
			capText string
			ocrText string
			err     error
		}
		results := make(map[int]vlmRes, len(selectedIdxs))
		var resMu sync.Mutex
		sem := make(chan struct{}, vlmConc)
		var wg sync.WaitGroup
		for _, imgIdx := range selectedIdxs {
			if len(images[imgIdx].Data) == 0 {
				continue
			}
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
				case <-vlmCtx.Done():
					resMu.Lock()
					results[idx] = vlmRes{err: vlmCtx.Err()}
					resMu.Unlock()
					return
				}
				defer func() { <-sem }()
				var capText, ocrText string
				var vErr error
				for attempt := 0; attempt < 2; attempt++ {
					if vlmCtx.Err() != nil {
						vErr = vlmCtx.Err()
						break
					}
					imgCtx, imgCancel := context.WithTimeout(vlmCtx, 55*time.Second)
					capText, ocrText, vErr = w.Multimodal.DescribeImage(imgCtx, opts.VLMModelID, images[idx].MimeType, images[idx].Data, opts.VLMPipeline, vlmPrompt)
					imgCancel()
					if vErr == nil {
						break
					}
					if attempt == 0 && vlmCtx.Err() == nil {
						select {
						case <-time.After(1500 * time.Millisecond):
						case <-vlmCtx.Done():
						}
					}
				}
				resMu.Lock()
				results[idx] = vlmRes{capText: capText, ocrText: ocrText, err: vErr}
				resMu.Unlock()
			}(imgIdx)
		}
		wg.Wait()

		var annotations []string
		for _, idx := range selectedIdxs {
			if len(images[idx].Data) == 0 {
				continue
			}
			r := results[idx]
			if r.err != nil {
				log.Printf("[docreader] VLM describe image %s failed (pipeline=%s): %v", images[idx].Filename, opts.VLMPipeline, r.err)
				continue
			}
			images[idx].Caption = r.capText
			images[idx].OCRText = r.ocrText
			var descParts []string
			if r.capText != "" {
				descParts = append(descParts, r.capText)
			}
			if r.ocrText != "" {
				descParts = append(descParts, "OCR: "+r.ocrText)
			}
			if len(descParts) > 0 {
				note := strings.Join(descParts, " | ")
				if images[idx].PublicURL != "" {
					// Inject caption inline right after the image reference so heading + prose + chart data stay in the SAME chunk.
					// Only append to the trailing VLM appendix if the image URL wasn't present in markdown (orphan image),
					// avoiding 2x raw_markdown bloat and duplicate vector chunks competing for Top-K retrieval slots.
					hasInlineRef := strings.Contains(md, "("+images[idx].PublicURL+")")
					md = injectInlineImageCaption(md, images[idx].PublicURL, note)
					if !hasInlineRef {
						annotations = append(annotations, fmt.Sprintf("- ![%s](%s) — %s", images[idx].Filename, images[idx].PublicURL, note))
					}
				} else {
					annotations = append(annotations, fmt.Sprintf("- [%s] %s", images[idx].Filename, note))
				}
			}
		}
		if len(annotations) > 0 {
			md = strings.TrimRight(md, "\n") + "\n\n## 文档插图多模态理解 (VLM)\n" + strings.Join(annotations, "\n") + "\n"
		}
	}

	trace.DurationMs = time.Since(started).Milliseconds()
	return &ParseRichResult{
		Markdown:   md,
		EngineUsed: engineUsed,
		Trace:      trace,
		Images:     images,
	}, nil
}

func (w *WeKnoraDocReaderParser) parseViaGRPC(ctx context.Context, addr, filename, ext string, data []byte, parserEngine string) (string, []core.ParsedImageAsset, map[string]string, error) {
	conn, err := dialDocReader(addr)
	if err != nil {
		return "", nil, nil, fmt.Errorf("dial docreader %s: %w", addr, err)
	}
	defer conn.Close()

	client := docreaderpb.NewDocReaderClient(conn)
	callCtx, cancel := context.WithTimeout(w.authContext(ctx, ""), 150*time.Second)
	defer cancel()

	if strings.TrimSpace(parserEngine) == "" {
		parserEngine = "builtin"
	}
	overrides := w.buildOverridesMap(ctx)
	req := &docreaderpb.ReadRequest{
		FileContent: data,
		FileName:    filename,
		FileType:    ext,
		Title:       strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename)),
		RequestId:   "cd-" + uuid.NewString()[:8],
		Config: &docreaderpb.ReadConfig{
			ParserEngine:          parserEngine,
			ParserEngineOverrides: overrides,
		},
	}

	stream, err := client.ReadStream(callCtx, req)
	if err != nil {
		return "", nil, nil, fmt.Errorf("ReadStream rpc: %w", err)
	}

	var markdown string
	var metaMap map[string]string
	batchID := uuid.NewString()[:8]
	var rawImages []*docreaderpb.ImageRef

	for {
		frame, rErr := stream.Recv()
		if errors.Is(rErr, io.EOF) {
			break
		}
		if rErr != nil {
			return "", nil, nil, fmt.Errorf("ReadStream recv: %w", rErr)
		}
		switch p := frame.GetPayload().(type) {
		case *docreaderpb.ReadStreamResponse_Meta:
			if p.Meta != nil {
				if p.Meta.GetError() != "" {
					return "", nil, nil, fmt.Errorf("docreader error: %s", p.Meta.GetError())
				}
				markdown = p.Meta.GetMarkdownContent()
				if m := p.Meta.GetMetadata(); len(m) > 0 {
					metaMap = make(map[string]string, len(m))
					for k, v := range m {
						metaMap[k] = v
					}
				}
			}
		case *docreaderpb.ReadStreamResponse_Image:
			if p.Image != nil {
				rawImages = append(rawImages, p.Image)
			}
		}
	}

	// Persist extracted document images directly into CorpDock's ObjectStore with bounded 8-way concurrency,
	// skipping tiny (<1.5KB) decorative PDF/DOCX spacer strips BEFORE touching ObjectStore.
	type imgSlot struct {
		asset   core.ParsedImageAsset
		rawName string
		ok      bool
	}
	slots := make([]imgSlot, len(rawImages))
	sem := make(chan struct{}, 8)
	var wg sync.WaitGroup
	skipTiny := len(rawImages) > 8
	for idx, img := range rawImages {
		rawData := img.GetImageData()
		if len(rawData) == 0 || (skipTiny && len(rawData) < minEmbeddedDecorativeImageBytes) {
			continue
		}
		imgName := filepath.Base(strings.TrimSpace(img.GetFilename()))
		if imgName == "" || imgName == "." || imgName == "/" {
			imgName = fmt.Sprintf("img-%d.png", idx+1)
		}
		mt := strings.TrimSpace(img.GetMimeType())
		if mt == "" {
			mt = "image/png"
		}
		asset := core.ParsedImageAsset{
			Filename:    imgName,
			MimeType:    mt,
			OriginalRef: strings.TrimSpace(img.GetOriginalRef()),
			Data:        rawData,
		}
		rawFN := strings.TrimSpace(img.GetFilename())
		if w.ObjectStore == nil {
			slots[idx] = imgSlot{asset: asset, rawName: rawFN, ok: true}
			continue
		}
		wg.Add(1)
		go func(i int, a core.ParsedImageAsset, rfn string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			objKey := fmt.Sprintf("kb-images/%s/%s", batchID, a.Filename)
			if meta, putErr := w.ObjectStore.Put(ctx, objKey, bytes.NewReader(a.Data), int64(len(a.Data)), a.MimeType); putErr == nil {
				a.ObjectKey = meta.Key
				a.PublicURL = "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
			}
			slots[i] = imgSlot{asset: a, rawName: rfn, ok: true}
		}(idx, asset, rawFN)
	}
	wg.Wait()

	assets := make([]core.ParsedImageAsset, 0, len(rawImages))
	replPairs := make([]string, 0, len(rawImages)*4)
	for _, sl := range slots {
		if !sl.ok {
			continue
		}
		if sl.asset.PublicURL != "" {
			if sl.asset.OriginalRef != "" {
				replPairs = append(replPairs, sl.asset.OriginalRef, sl.asset.PublicURL)
			}
			if sl.rawName != "" {
				replPairs = append(replPairs, "("+sl.rawName+")", "("+sl.asset.PublicURL+")")
			}
		}
		assets = append(assets, sl.asset)
	}
	if len(replPairs) > 0 {
		markdown = strings.NewReplacer(replPairs...).Replace(markdown)
	}

	if strings.TrimSpace(markdown) == "" {
		if len(assets) > 0 {
			var sb strings.Builder
			for i, a := range assets {
				ref := a.PublicURL
				if ref == "" {
					ref = a.Filename
				}
				fmt.Fprintf(&sb, "### Page %d\n\n![%s](%s)\n\n", i+1, a.Filename, ref)
			}
			markdown = sb.String()
		} else {
			return "", assets, metaMap, fmt.Errorf("docreader returned empty markdown for %s", filename)
		}
	}
	return markdown, assets, metaMap, nil
}

// detectImageDominatedDocument identifies scanned PDFs and rasterized slide decks where selectable
// text is absent or minimal and the extracted page images carry the primary document content.
func detectImageDominatedDocument(md string, images []core.ParsedImageAsset, meta map[string]string) bool {
	if len(images) == 0 {
		return false
	}
	if meta != nil && strings.EqualFold(strings.TrimSpace(meta["image_source_type"]), "scanned_pdf") {
		pageCnt, _ := strconv.Atoi(strings.TrimSpace(meta["page_count"]))
		scanCnt, _ := strconv.Atoi(strings.TrimSpace(meta["scanned_page_count"]))
		// DocReader sets image_source_type="scanned_pdf" whenever even 1 cover page is scanned.
		// Only enter 48-page full-scan mode if >=50% of pages are scanned (or counts are absent).
		if pageCnt <= 0 || scanCnt*2 >= pageCnt {
			return true
		}
	}
	if len(images) < 4 {
		return false
	}
	nonSpaceRunes := 0
	for _, line := range strings.Split(md, "\n") {
		tr := strings.TrimSpace(line)
		if tr == "" || strings.HasPrefix(tr, "![") || strings.HasPrefix(tr, "---") {
			continue
		}
		for _, r := range tr {
			if r > ' ' && r != '#' && r != '-' && r != '*' {
				nonSpaceRunes++
			}
		}
	}
	return nonSpaceRunes < len(images)*60
}

// Inspect probes a WeKnora DocReader gRPC endpoint via GetInfo + ListEngines.
func (w *WeKnoraDocReaderParser) Inspect(ctx context.Context, addrOverride, tokenOverride string) DocReaderInfo {
	start := time.Now()
	addr := w.resolveAddr(ctx)
	if strings.TrimSpace(addrOverride) != "" {
		addr = normalizeGRPCAddr(addrOverride)
	}
	res := DocReaderInfo{Endpoint: addr}

	conn, err := dialDocReader(addr)
	if err != nil {
		res.Error = err.Error()
		res.LatencyMs = time.Since(start).Milliseconds()
		return res
	}
	defer conn.Close()

	client := docreaderpb.NewDocReaderClient(conn)
	callCtx, cancel := context.WithTimeout(w.authContext(ctx, tokenOverride), 8*time.Second)
	defer cancel()

	info, err := client.GetInfo(callCtx, &docreaderpb.GetInfoRequest{})
	if err != nil {
		res.Error = err.Error()
		res.LatencyMs = time.Since(start).Milliseconds()
		return res
	}
	res.Version = info.GetVersion()
	res.CommitID = info.GetCommitId()

	if engResp, err := client.ListEngines(callCtx, &docreaderpb.ListEnginesRequest{}); err == nil && engResp != nil {
		for _, e := range engResp.GetEngines() {
			res.Engines = append(res.Engines, DocReaderEngineItem{
				Name:              e.GetName(),
				Description:       e.GetDescription(),
				FileTypes:         e.GetFileTypes(),
				Available:         e.GetAvailable(),
				UnavailableReason: e.GetUnavailableReason(),
			})
		}
	}
	res.OK = true
	res.LatencyMs = time.Since(start).Milliseconds()
	return res
}

// Catalog builds the complete WeKnora-style 2-column parser engine catalog (live gRPC + native + optional self-hosted/cloud engines).
func (w *WeKnoraDocReaderParser) Catalog(ctx context.Context) (DocReaderInfo, []ParserCatalogItem, map[string]any) {
	info := w.Inspect(ctx, "", "")
	ov := w.LoadOverrides(ctx)

	liveMap := map[string]DocReaderEngineItem{}
	for _, e := range info.Engines {
		liveMap[strings.ToLower(e.Name)] = e
	}

	builtinLive, hasBuiltin := liveMap["builtin"]
	mdLive, hasMD := liveMap["markitdown"]
	odlLive, hasODL := liveMap["opendataloader"]

	hasKey := func(enc string) bool {
		if w.Vault == nil || enc == "" {
			return false
		}
		d, err := w.Vault.Decrypt(enc)
		return err == nil && strings.TrimSpace(d) != ""
	}
	maskKey := func(enc string) string {
		if w.Vault == nil || enc == "" {
			return ""
		}
		d, _ := w.Vault.Decrypt(enc)
		return crypto.Mask(d)
	}

	catalog := []ParserCatalogItem{
		{
			ID:                "builtin",
			Badge:             "内",
			BadgeColor:        "emerald",
			DisplayName:       "内置",
			Description:       "DocReader 内置解析引擎（docx/pdf/xlsx/pptx/xmind 等复杂格式）",
			FileTypes:         firstSlice(builtinLive.FileTypes, []string{"pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "epub", "xmind", "html", "png", "jpg"}),
			Available:         info.OK && (!hasBuiltin || builtinLive.Available),
			UnavailableReason: firstNonEmpty(builtinLive.UnavailableReason, info.Error),
			Configurable:      true,
			ConfigFields:      []string{"builtin_addr"},
		},
		{
			ID:           "simple",
			Badge:        "S",
			BadgeColor:   "slate",
			DisplayName:  "Simple",
			Description:  "简单格式 & 图片解析（Go 进程内解析，无需外部服务）",
			FileTypes:    []string{"md", "txt", "csv", "json", "html", "png", "jpg", "jpeg", "webp"},
			Available:    true,
			Configurable: false,
		},
		{
			ID:                "markitdown",
			Badge:             "M",
			BadgeColor:        "sky",
			DisplayName:       "MarkItDown",
			Description:       "Microsoft MarkItDown 文档转换工具（支持 PDF/Office/CSV/HTML 等）",
			FileTypes:         firstSlice(mdLive.FileTypes, []string{"csv", "doc", "docx", "md", "pdf", "ppt", "pptx", "xls", "xlsx"}),
			Available:         info.OK && hasMD && mdLive.Available,
			UnavailableReason: firstNonEmpty(mdLive.UnavailableReason, "依赖 WeKnora DocReader 服务"),
			Configurable:      false,
		},
		{
			ID:                "opendataloader",
			Badge:             "O",
			BadgeColor:        "indigo",
			DisplayName:       "OpenDataLoader",
			Description:       "OpenDataLoader PDF 解析引擎（高精度版面与多栏分析，内置 Java 11+）",
			FileTypes:         firstSlice(odlLive.FileTypes, []string{"pdf"}),
			Available:         info.OK && hasODL && odlLive.Available && ov.OpenDataLoaderEnabled,
			UnavailableReason: firstNonEmpty(odlLive.UnavailableReason, "未启用或 DocReader 未连通"),
			Configurable:      true,
			ConfigFields:      []string{"opendataloader_enabled"},
		},
		{
			ID:                "mineru",
			Badge:             "M",
			BadgeColor:        "violet",
			DisplayName:       "MinerU",
			Description:       "MinerU 自部署服务（复杂学术公式与扫描版面恢复）",
			FileTypes:         []string{"pdf", "png", "jpg"},
			Available:         strings.TrimSpace(ov.MinerUEndpoint) != "",
			UnavailableReason: "未配置 MinerU 自部署服务地址",
			Configurable:      true,
			ConfigFields:      []string{"mineru_endpoint", "mineru_api_key"},
		},
		{
			ID:                "mineru_cloud",
			Badge:             "M",
			BadgeColor:        "purple",
			DisplayName:       "MinerU Cloud",
			Description:       "MinerU Cloud API（云端按量高精度 PDF 解析）",
			FileTypes:         []string{"pdf", "doc", "docx", "ppt", "pptx"},
			Available:         hasKey(ov.MinerUCloudAPIKeyEncrypted),
			UnavailableReason: "未配置 MinerU Cloud API Key",
			Configurable:      true,
			ConfigFields:      []string{"mineru_cloud_api_key"},
		},
		{
			ID:                "paddleocr_vl",
			Badge:             "P",
			BadgeColor:        "fuchsia",
			DisplayName:       "PaddleOCR-VL",
			Description:       "PaddleOCR-VL 自部署服务（中文扫描件与手写体视觉 OCR）",
			FileTypes:         []string{"pdf", "png", "jpg", "jpeg", "webp"},
			Available:         strings.TrimSpace(ov.PaddleOCRVLEndpoint) != "",
			UnavailableReason: "未配置 PaddleOCR-VL 自部署端点",
			Configurable:      true,
			ConfigFields:      []string{"paddleocr_vl_endpoint", "paddleocr_vl_model"},
		},
		{
			ID:                "paddleocr_vl_cloud",
			Badge:             "P",
			BadgeColor:        "pink",
			DisplayName:       "PaddleOCR-VL Cloud",
			Description:       "PaddleOCR-VL 云 API（百度飞桨 AI Studio 云端 OCR）",
			FileTypes:         []string{"pdf", "png", "jpg", "jpeg"},
			Available:         hasKey(ov.PaddleOCRVLCloudAPIKeyEnc),
			UnavailableReason: "未配置 PaddleOCR-VL Cloud API Key",
			Configurable:      true,
			ConfigFields:      []string{"paddleocr_vl_cloud_api_key"},
		},
	}

	sanitizedOverrides := map[string]any{
		"builtin_addr":               ov.BuiltinAddr,
		"mineru_endpoint":            ov.MinerUEndpoint,
		"has_mineru_api_key":         hasKey(ov.MinerUAPIKeyEncrypted),
		"masked_mineru_api_key":      maskKey(ov.MinerUAPIKeyEncrypted),
		"has_mineru_cloud_api_key":   hasKey(ov.MinerUCloudAPIKeyEncrypted),
		"masked_mineru_cloud_key":    maskKey(ov.MinerUCloudAPIKeyEncrypted),
		"paddleocr_vl_endpoint":      ov.PaddleOCRVLEndpoint,
		"paddleocr_vl_model":         ov.PaddleOCRVLModel,
		"has_paddleocr_cloud_key":    hasKey(ov.PaddleOCRVLCloudAPIKeyEnc),
		"masked_paddleocr_cloud_key": maskKey(ov.PaddleOCRVLCloudAPIKeyEnc),
		"opendataloader_enabled":     ov.OpenDataLoaderEnabled,
	}
	return info, catalog, sanitizedOverrides
}

func firstSlice(a, b []string) []string {
	var cleaned []string
	for _, s := range a {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			cleaned = append(cleaned, trimmed)
		}
	}
	if len(cleaned) > 0 {
		return cleaned
	}
	return b
}

// vlmContextPriorityBoost checks local Markdown surrounding an image reference for high-value
// visual cues (tables, charts, compliance matrices, diagrams, appendices) so critical data tables
// and figures naturally outrank decorative icons/photos.
func vlmContextPriorityBoost(md string, pos int) float64 {
	if pos < 0 || md == "" {
		return 1.0
	}
	lo := pos - 240
	if lo < 0 {
		lo = 0
	}
	hi := pos + 240
	if hi > len(md) {
		hi = len(md)
	}
	window := strings.ToLower(md[lo:hi])
	for _, kw := range []string{
		"figure 1", "fig. 1", "architecture", "framework", "overview", "rohs", "hazardous", "架构图", "流程图",
	} {
		if strings.Contains(window, kw) {
			return 2.2
		}
	}
	for _, kw := range []string{
		"table", "specification", "appendix", "matrix", "chart", "figure", "fig.",
		"diagram", "benchmark", "result", "summary", "表", "图", "规格", "参数", "清单", "附录", "架构", "流程",
	} {
		if strings.Contains(window, kw) {
			return 1.6
		}
	}
	return 1.0
}

// selectTopImagesForVLM prioritizes high-information charts/diagrams/tables over small icons or
// hash-ordered ZIP entries (MinerU Cloud names images by SHA-256 hash!), deduplicates repeated
// byte-identical logos/icons, and combines stratified full-document coverage (50% of budget) with
// global highest-information priority (50% of budget) so adjacent full-page tables never starve
// each other. Selected indices are returned in actual document appearance order.
func selectTopImagesForVLM(md string, images []core.ParsedImageAsset, limit int) []int {
	if limit <= 0 || len(images) == 0 {
		return nil
	}
	type cand struct {
		idx      int
		pos      int
		size     int
		score    float64
		referred bool
	}
	seenHash := make(map[[32]byte]bool, len(images))
	cands := make([]cand, 0, len(images))
	for i, img := range images {
		if len(img.Data) == 0 {
			continue
		}
		sum := sha256.Sum256(img.Data)
		if seenHash[sum] {
			continue
		}
		seenHash[sum] = true
		pos := -1
		if img.PublicURL != "" {
			pos = strings.Index(md, img.PublicURL)
		}
		if pos < 0 && img.Filename != "" {
			pos = strings.Index(md, img.Filename)
		}
		boost := vlmContextPriorityBoost(md, pos)
		cands = append(cands, cand{
			idx:      i,
			pos:      pos,
			size:     len(img.Data),
			score:    float64(len(img.Data)) * boost,
			referred: pos >= 0,
		})
	}
	if len(cands) <= limit {
		sort.SliceStable(cands, func(i, j int) bool {
			if cands[i].pos >= 0 && cands[j].pos >= 0 && cands[i].pos != cands[j].pos {
				return cands[i].pos < cands[j].pos
			}
			return cands[i].idx < cands[j].idx
		})
		out := make([]int, len(cands))
		for i, c := range cands {
			out[i] = c.idx
		}
		return out
	}

	const substantialImageBytes = 8192
	var bigRef, smallRef, unrefCands []cand
	for _, c := range cands {
		if !c.referred {
			unrefCands = append(unrefCands, c)
		} else if c.size >= substantialImageBytes {
			bigRef = append(bigRef, c)
		} else {
			smallRef = append(smallRef, c)
		}
	}
	sortByPos := func(list []cand) {
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].pos != list[j].pos {
				return list[i].pos < list[j].pos
			}
			return list[i].idx < list[j].idx
		})
	}
	sortByPos(bigRef)
	pickedMap := make(map[int]cand, limit)

	// Pass 1 (50% of budget): stratified document-spread coverage so every section has visual context.
	if len(bigRef) > 0 {
		buckets := (limit + 1) / 2
		if buckets < 1 {
			buckets = 1
		}
		if len(bigRef) < buckets {
			buckets = len(bigRef)
		}
		for b := 0; b < buckets; b++ {
			lo := b * len(bigRef) / buckets
			hi := (b + 1) * len(bigRef) / buckets
			if hi <= lo {
				continue
			}
			best := bigRef[lo]
			for _, c := range bigRef[lo+1 : hi] {
				if c.score > best.score {
					best = c
				}
			}
			pickedMap[best.idx] = best
		}
	}

	// Pass 2 (remaining 50% of budget): global highest information-value figures/tables across the
	// entire document so two massive full-page tables in the same section never evict each other.
	fillByScore := func(pool []cand) {
		if len(pickedMap) >= limit || len(pool) == 0 {
			return
		}
		rest := make([]cand, 0, len(pool))
		for _, c := range pool {
			if _, ok := pickedMap[c.idx]; !ok {
				rest = append(rest, c)
			}
		}
		sort.SliceStable(rest, func(i, j int) bool { return rest[i].score > rest[j].score })
		for _, c := range rest {
			if len(pickedMap) >= limit {
				break
			}
			pickedMap[c.idx] = c
		}
	}
	fillByScore(bigRef)
	fillByScore(smallRef)
	fillByScore(unrefCands)
	picked := make([]cand, 0, len(pickedMap))
	for _, c := range pickedMap {
		picked = append(picked, c)
	}
	// Re-sort picked images by appearance order in the document for coherent reading/annotation order
	sort.SliceStable(picked, func(i, j int) bool {
		if picked[i].pos >= 0 && picked[j].pos >= 0 && picked[i].pos != picked[j].pos {
			return picked[i].pos < picked[j].pos
		}
		return picked[i].idx < picked[j].idx
	})
	out := make([]int, len(picked))
	for i, c := range picked {
		out[i] = c.idx
	}
	return out
}

// injectInlineImageCaption inserts a concise blockquote caption directly underneath the matching
// Markdown image reference so section headings, prose, and chart/figure OCR stay in the SAME RAG chunk.
func injectInlineImageCaption(md, publicURL, note string) string {
	if publicURL == "" || note == "" {
		return md
	}
	needle := "(" + publicURL + ")"
	idx := strings.Index(md, needle)
	if idx < 0 {
		return md
	}
	end := idx + len(needle)
	// Avoid double-injecting if already present
	after := md[end:]
	if strings.HasPrefix(strings.TrimLeft(after, " \t\r\n"), "> [图注]") {
		return md
	}
	return md[:end] + "\n> [图注] " + note + "\n" + after
}
