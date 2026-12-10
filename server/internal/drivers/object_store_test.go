package drivers

import (
	"bytes"
	"context"
	"io"
	"testing"

	"github.com/minio/minio-go/v7"
)

func TestSanitizeObjectKey(t *testing.T) {
	if got, err := SanitizeObjectKey("/kb-docs/kb-1/report.pdf"); err != nil || got != "kb-docs/kb-1/report.pdf" {
		t.Fatalf("unexpected clean key: %q err=%v", got, err)
	}
	if _, err := SanitizeObjectKey("../../etc/passwd"); err == nil {
		t.Fatalf("expected path traversal rejection")
	}
	if _, err := SanitizeObjectKey("   "); err == nil {
		t.Fatalf("expected empty key rejection")
	}
}

func TestNormalizeS3EndpointAndLookup(t *testing.T) {
	ep, ssl := NormalizeS3Endpoint("https://oss-cn-hangzhou.aliyuncs.com/", false)
	if ep != "oss-cn-hangzhou.aliyuncs.com" || !ssl {
		t.Fatalf("unexpected normalized endpoint: %s ssl=%v", ep, ssl)
	}
	ep2, ssl2 := NormalizeS3Endpoint("http://rustfs:9000", true)
	if ep2 != "rustfs:9000" || ssl2 {
		t.Fatalf("unexpected normalized http endpoint: %s ssl=%v", ep2, ssl2)
	}
	if got := ResolveBucketLookup("aliyun_oss", false); got != minio.BucketLookupDNS {
		t.Fatalf("aliyun_oss must default to virtual-host DNS lookup, got %v", got)
	}
	if got := ResolveBucketLookup("rustfs", true); got != minio.BucketLookupPath {
		t.Fatalf("rustfs must use path-style lookup, got %v", got)
	}
}

func TestLocalObjectStoreCRUDProbeAndMigrate(t *testing.T) {
	ctx := context.Background()
	src := NewLocalObjectStore(t.TempDir())
	dst := NewLocalObjectStore(t.TempDir())

	if _, err := ProbeObjectStore(ctx, src); err != nil {
		t.Fatalf("probe local store failed: %v", err)
	}

	payload := []byte("hello corpdock s3 object storage")
	meta, err := src.Put(ctx, "kb-docs/kb-company/demo.md", bytes.NewReader(payload), int64(len(payload)), "text/markdown")
	if err != nil {
		t.Fatalf("put failed: %v", err)
	}
	if meta.Size != int64(len(payload)) || meta.Key != "kb-docs/kb-company/demo.md" {
		t.Fatalf("unexpected meta: %+v", meta)
	}

	rc, _, err := src.Get(ctx, "kb-docs/kb-company/demo.md")
	if err != nil {
		t.Fatalf("get failed: %v", err)
	}
	got, _ := io.ReadAll(rc)
	_ = rc.Close()
	if string(got) != string(payload) {
		t.Fatalf("read mismatch: %q", string(got))
	}

	rep, err := MigrateObjects(ctx, src, dst, "kb-docs/")
	if err != nil {
		t.Fatalf("migrate failed: %v", err)
	}
	if rep.MigratedCount != 1 || rep.FailedCount != 0 || rep.BytesCopied != int64(len(payload)) {
		t.Fatalf("unexpected migration report: %+v", rep)
	}
	if _, err := dst.Stat(ctx, "kb-docs/kb-company/demo.md"); err != nil {
		t.Fatalf("migrated object missing on dst: %v", err)
	}
}
