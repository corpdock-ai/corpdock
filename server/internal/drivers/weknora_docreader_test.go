package drivers

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/docreaderpb"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type mockDocReaderServer struct {
	docreaderpb.UnimplementedDocReaderServer
	expectedToken string
}

func (m *mockDocReaderServer) checkAuth(ctx context.Context) error {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return status.Error(codes.Unauthenticated, "missing metadata")
	}
	vals := md.Get("authorization")
	if len(vals) == 0 || vals[0] != "Bearer "+m.expectedToken {
		return status.Error(codes.Unauthenticated, "invalid token")
	}
	return nil
}

func (m *mockDocReaderServer) GetInfo(ctx context.Context, _ *docreaderpb.GetInfoRequest) (*docreaderpb.GetInfoResponse, error) {
	if err := m.checkAuth(ctx); err != nil {
		return nil, err
	}
	return &docreaderpb.GetInfoResponse{Version: "0.9.5-test", CommitId: "abc1234"}, nil
}

func (m *mockDocReaderServer) ListEngines(ctx context.Context, _ *docreaderpb.ListEnginesRequest) (*docreaderpb.ListEnginesResponse, error) {
	if err := m.checkAuth(ctx); err != nil {
		return nil, err
	}
	return &docreaderpb.ListEnginesResponse{
		Engines: []*docreaderpb.ParserEngineInfo{
			{Name: "builtin", Description: "Built-in multi-format parser", FileTypes: []string{"pdf", "docx", "xlsx", "pptx", "xmind"}, Available: true},
		},
	}, nil
}

func (m *mockDocReaderServer) ReadStream(req *docreaderpb.ReadRequest, stream docreaderpb.DocReader_ReadStreamServer) error {
	if err := m.checkAuth(stream.Context()); err != nil {
		return err
	}
	if err := stream.Send(&docreaderpb.ReadStreamResponse{
		Payload: &docreaderpb.ReadStreamResponse_Meta{
			Meta: &docreaderpb.ReadStreamMeta{
				MarkdownContent: "# 解析报告\n\n原始文件：" + req.GetFileName() + "\n\n![图表](fig1.png)\n",
				ImageCount:      1,
			},
		},
	}); err != nil {
		return err
	}
	return stream.Send(&docreaderpb.ReadStreamResponse{
		Payload: &docreaderpb.ReadStreamResponse_Image{
			Image: &docreaderpb.ImageRef{
				Filename:    "fig1.png",
				OriginalRef: "fig1.png",
				MimeType:    "image/png",
				ImageData:   []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A},
			},
		},
	})
}

func TestWeKnoraDocReaderParserStreamAndObjectStore(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen failed: %v", err)
	}
	srv := grpc.NewServer()
	docreaderpb.RegisterDocReaderServer(srv, &mockDocReaderServer{expectedToken: "test-secret-token-123456"})
	go srv.Serve(lis)
	defer srv.Stop()

	objStore := NewLocalObjectStore(t.TempDir())
	parser := NewWeKnoraDocReaderParser(lis.Addr().String(), "test-secret-token-123456", nil, objStore)

	ctx := context.Background()
	info := parser.Inspect(ctx, "", "")
	if !info.OK || info.Version != "0.9.5-test" || len(info.Engines) != 1 {
		t.Fatalf("expected healthy inspect response, got %+v", info)
	}

	md, err := parser.ParseToMarkdown(ctx, "annual_report.pdf", bytes.NewReader([]byte("%PDF-1.4 mock")))
	if err != nil {
		t.Fatalf("ParseToMarkdown failed: %v", err)
	}
	if !strings.Contains(md, "annual_report.pdf") {
		t.Fatalf("missing parsed filename in markdown: %s", md)
	}
	if !strings.Contains(md, "/api/v1/storage/download?key=kb-images") {
		t.Fatalf("expected extracted image URL rewritten to ObjectStore download link, got: %s", md)
	}
	objs, _ := objStore.List(ctx, "kb-images/", 20)
	if len(objs) != 1 {
		t.Fatalf("expected 1 extracted image archived in ObjectStore, got %d", len(objs))
	}
}

func TestSelectTopImagesForVLMAndInlineCaption(t *testing.T) {
	md := "# Slide 1\n![](url-small)\n\n# Slide 7\n![](url-chart-big)\n\n# Slide 12\n![](url-fig-med)\n"
	imgs := []core.ParsedImageAsset{
		{Filename: "a.jpg", PublicURL: "url-small", Data: make([]byte, 3000)},
		{Filename: "b.jpg", PublicURL: "url-fig-med", Data: make([]byte, 45000)},
		{Filename: "c.jpg", PublicURL: "url-chart-big", Data: make([]byte, 180000)},
		{Filename: "d.jpg", PublicURL: "url-unreferenced", Data: make([]byte, 250000)},
	}
	picked := selectTopImagesForVLM(md, imgs, 2)
	if len(picked) != 2 {
		t.Fatalf("expected 2 picked images, got %d", len(picked))
	}
	// Should pick the two largest REFERENCED charts (idx 2 then idx 1, ordered by document position)
	if picked[0] != 2 || picked[1] != 1 {
		t.Fatalf("expected picked=[2, 1] (chart-big before fig-med), got %v", picked)
	}
	annotated := injectInlineImageCaption(md, "url-chart-big", "86% users under 35")
	if !strings.Contains(annotated, "![](url-chart-big)\n> [图注] 86% users under 35\n") {
		t.Fatalf("expected inline blockquote caption right below image, got:\n%s", annotated)
	}
	// Idempotency check
	annotated2 := injectInlineImageCaption(annotated, "url-chart-big", "86% users under 35")
	if annotated2 != annotated {
		t.Fatalf("expected injectInlineImageCaption to be idempotent")
	}
}

func TestDetectImageDominatedDocument(t *testing.T) {
	imgs := make([]core.ParsedImageAsset, 10)
	if !detectImageDominatedDocument("some text", imgs[:1], map[string]string{"image_source_type": "scanned_pdf"}) {
		t.Fatalf("expected scanned_pdf metadata to trigger image-dominated mode")
	}
	if detectImageDominatedDocument(strings.Repeat("native manual text ", 60), imgs, map[string]string{
		"image_source_type": "scanned_pdf", "page_count": "170", "scanned_page_count": "1",
	}) {
		t.Fatalf("1 scanned cover page in a 170p text manual should NOT trigger full-scan mode")
	}
	slideMD := "![](p1.jpg)\n![](p2.jpg)\n---\n### Slide\n"
	if !detectImageDominatedDocument(slideMD, imgs, nil) {
		t.Fatalf("expected 10-image near-zero-text markdown to trigger image-dominated mode")
	}
	richMD := strings.Repeat("The transformer architecture uses multi-head self-attention mechanisms extensively. ", 20)
	if detectImageDominatedDocument(richMD, imgs, nil) {
		t.Fatalf("expected text-rich paper NOT to trigger image-dominated mode")
	}
}

func TestSelectTopImagesForVLM_AdjacentLargeTablesAndDedup(t *testing.T) {
	var md strings.Builder
	imgs := make([]core.ParsedImageAsset, 0, 42)
	makeUnique := func(size int, tag byte) []byte {
		b := make([]byte, size)
		b[0] = tag
		b[len(b)-1] = tag
		return b
	}
	// 36 small 10KB button icons spread across pages 1..150 (with 4 exact byte duplicates)
	dupIcon := makeUnique(10000, 0x77)
	for i := 0; i < 36; i++ {
		u := fmt.Sprintf("icon-%d.jpg", i)
		fmt.Fprintf(&md, "\nSection %d ![](%s)\n", i, u)
		data := makeUnique(10000+i*10, byte(i+1))
		if i >= 2 && i <= 5 {
			data = dupIcon
		}
		imgs = append(imgs, core.ParsedImageAsset{Filename: u, PublicURL: u, Data: data})
	}
	// Two massive adjacent full-page compliance tables at the very end (pages 160 & 161)
	md.WriteString("\n## Appendix China RoHS Hazardous Substances Table\n![](rohs-p160.jpg)\n![](rohs-p161.jpg)\n")
	imgs = append(imgs,
		core.ParsedImageAsset{Filename: "rohs-p160.jpg", PublicURL: "rohs-p160.jpg", Data: makeUnique(422000, 0xA1)},
		core.ParsedImageAsset{Filename: "rohs-p161.jpg", PublicURL: "rohs-p161.jpg", Data: makeUnique(1018000, 0xA2)},
	)

	picked := selectTopImagesForVLM(md.String(), imgs, 12)
	if len(picked) != 12 {
		t.Fatalf("expected 12 picked images, got %d", len(picked))
	}
	hasP160, hasP161 := false, false
	for _, idx := range picked {
		if imgs[idx].Filename == "rohs-p160.jpg" {
			hasP160 = true
		}
		if imgs[idx].Filename == "rohs-p161.jpg" {
			hasP161 = true
		}
	}
	if !hasP160 || !hasP161 {
		t.Fatalf("expected BOTH adjacent full-page RoHS tables to be selected (p160=%v p161=%v)", hasP160, hasP161)
	}
}

func TestParseRich_UnconfiguredSelfHostedEngineMarksFallback(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen failed: %v", err)
	}
	srv := grpc.NewServer()
	docreaderpb.RegisterDocReaderServer(srv, &mockDocReaderServer{expectedToken: "tok-fallback"})
	go srv.Serve(lis)
	defer srv.Stop()

	parser := NewWeKnoraDocReaderParser(lis.Addr().String(), "tok-fallback", nil, NewLocalObjectStore(t.TempDir()))
	res, err := parser.ParseRich(context.Background(), "sample.pdf", bytes.NewReader([]byte("%PDF-1.4 mock")), DocParseOptions{
		ForcedEngine: "mineru",
	})
	if err != nil {
		t.Fatalf("ParseRich unexpected err: %v", err)
	}
	if !res.Trace.Fallback || res.Trace.FallbackFrom != "mineru" || res.Trace.ActualEngine != "weknora-docreader:builtin" {
		t.Fatalf("expected explicit fallback trace from unconfigured mineru -> builtin, got %+v", res.Trace)
	}
	if !strings.Contains(res.EngineUsed, "fallback<-mineru") {
		t.Fatalf("expected EngineUsed to display fallback<-mineru, got %q", res.EngineUsed)
	}
}
