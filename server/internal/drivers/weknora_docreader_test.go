package drivers

import (
	"bytes"
	"context"
	"net"
	"strings"
	"testing"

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
