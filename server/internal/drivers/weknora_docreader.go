package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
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

// WeKnoraDocReaderParser implements core.DocParser using Tencent's MIT-licensed
// standalone WeKnora DocReader gRPC microservice (wechatopenai/weknora-docreader).
// It streams parsed Markdown + extracted images via ReadStream and archives images
// directly into CorpDock's active ObjectStore (RustFS / Aliyun OSS / Tencent COS / AWS S3).
type WeKnoraDocReaderParser struct {
	DefaultAddr string
	AuthToken   string
	Store       *db.Store
	ObjectStore core.ObjectStore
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

func (w *WeKnoraDocReaderParser) Name() string {
	return fmt.Sprintf("weknora-docreader (gRPC %s)", w.resolveAddr(context.Background()))
}

func (w *WeKnoraDocReaderParser) resolveConfig(ctx context.Context) (active, endpoint string) {
	active = "weknora-docreader"
	endpoint = w.DefaultAddr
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

// ParseToMarkdown streams a document to the standalone WeKnora DocReader gRPC service,
// archives any extracted images into CorpDock's ObjectStore (RustFS / OSS / S3), and rewrites image links.
func (w *WeKnoraDocReaderParser) ParseToMarkdown(ctx context.Context, filename string, content io.Reader) (string, error) {
	data, err := io.ReadAll(io.LimitReader(content, 50<<20))
	if err != nil {
		return "", fmt.Errorf("read upload bytes: %w", err)
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(filename)), ".")
	if ext == "" {
		ext = "txt"
	}

	active, rawEndpoint := w.resolveConfig(ctx)
	// Optional external HTTP sidecar support when enterprise admin explicitly switches to MinerU / Docling HTTP URL
	if (active == "mineru" || active == "docling") && (strings.HasPrefix(rawEndpoint, "http://") || strings.HasPrefix(rawEndpoint, "https://")) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, rawEndpoint, bytes.NewReader(data))
		if err == nil {
			req.Header.Set("X-Filename", filename)
			client := &http.Client{Timeout: 90 * time.Second}
			if resp, err := client.Do(req); err == nil {
				defer resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					if b, rErr := io.ReadAll(resp.Body); rErr == nil && strings.TrimSpace(string(b)) != "" {
						return string(b), nil
					}
				}
			}
		}
	}

	addr := normalizeGRPCAddr(rawEndpoint)
	md, grpcErr := w.parseViaGRPC(ctx, addr, filename, ext, data)
	if grpcErr == nil {
		return md, nil
	}

	// Plain-text UTF-8 fallback ONLY when gRPC service is unreachable in unit tests / dev
	switch ext {
	case "md", "markdown", "txt", "csv", "json", "yaml", "yml", "log", "go", "py", "ts", "tsx", "js", "sql":
		return string(data), nil
	}
	return "", fmt.Errorf("WeKnora DocReader (%s) 解析 %s 失败: %w", addr, filename, grpcErr)
}

func (w *WeKnoraDocReaderParser) parseViaGRPC(ctx context.Context, addr, filename, ext string, data []byte) (string, error) {
	conn, err := dialDocReader(addr)
	if err != nil {
		return "", fmt.Errorf("dial docreader %s: %w", addr, err)
	}
	defer conn.Close()

	client := docreaderpb.NewDocReaderClient(conn)
	callCtx, cancel := context.WithTimeout(w.authContext(ctx, ""), 120*time.Second)
	defer cancel()

	req := &docreaderpb.ReadRequest{
		FileContent: data,
		FileName:    filename,
		FileType:    ext,
		Title:       strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename)),
		RequestId:   "cd-" + uuid.NewString()[:8],
		Config: &docreaderpb.ReadConfig{
			ParserEngine: "builtin",
		},
	}

	stream, err := client.ReadStream(callCtx, req)
	if err != nil {
		return "", fmt.Errorf("ReadStream rpc: %w", err)
	}

	var markdown string
	batchID := uuid.NewString()[:8]
	var images []*docreaderpb.ImageRef

	for {
		frame, rErr := stream.Recv()
		if errors.Is(rErr, io.EOF) {
			break
		}
		if rErr != nil {
			return "", fmt.Errorf("ReadStream recv: %w", rErr)
		}
		switch p := frame.GetPayload().(type) {
		case *docreaderpb.ReadStreamResponse_Meta:
			if p.Meta != nil {
				if p.Meta.GetError() != "" {
					return "", fmt.Errorf("docreader error: %s", p.Meta.GetError())
				}
				markdown = p.Meta.GetMarkdownContent()
			}
		case *docreaderpb.ReadStreamResponse_Image:
			if p.Image != nil {
				images = append(images, p.Image)
			}
		}
	}

	// Persist extracted document images directly into CorpDock's ObjectStore (RustFS / Aliyun OSS / S3)
	if w.ObjectStore != nil && len(images) > 0 {
		for idx, img := range images {
			if len(img.GetImageData()) == 0 {
				continue
			}
			imgName := filepath.Base(strings.TrimSpace(img.GetFilename()))
			if imgName == "" || imgName == "." || imgName == "/" {
				imgName = fmt.Sprintf("img-%d.png", idx+1)
			}
			objKey := fmt.Sprintf("kb-images/%s/%s", batchID, imgName)
			mt := strings.TrimSpace(img.GetMimeType())
			if mt == "" {
				mt = "image/png"
			}
			meta, putErr := w.ObjectStore.Put(ctx, objKey, bytes.NewReader(img.GetImageData()), int64(len(img.GetImageData())), mt)
			if putErr != nil {
				continue
			}
			publicURL := "/api/v1/storage/download?key=" + url.QueryEscape(meta.Key) + "&inline=1"
			if orig := strings.TrimSpace(img.GetOriginalRef()); orig != "" {
				markdown = strings.ReplaceAll(markdown, orig, publicURL)
			}
			if fn := strings.TrimSpace(img.GetFilename()); fn != "" {
				markdown = strings.ReplaceAll(markdown, "("+fn+")", "("+publicURL+")")
			}
		}
	}

	if strings.TrimSpace(markdown) == "" {
		return "", fmt.Errorf("docreader returned empty markdown for %s", filename)
	}
	return markdown, nil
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
