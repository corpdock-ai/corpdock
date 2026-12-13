package drivers

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/minio/minio-go/v7"
)

func TestStorageProviderPresetsAndLookup(t *testing.T) {
	presets := StorageProviderPresets()
	if len(presets) < 9 {
		t.Fatalf("expected >= 9 storage presets, got %d", len(presets))
	}
	seen := map[string]bool{}
	for _, p := range presets {
		if p.ID == "" || p.Name == "" || p.Description == "" {
			t.Fatalf("incomplete storage preset: %+v", p)
		}
		if seen[p.ID] {
			t.Fatalf("duplicate storage preset ID: %s", p.ID)
		}
		seen[p.ID] = true
	}

	if got := ResolveBucketLookup("aliyun_oss", false); got != minio.BucketLookupDNS {
		t.Fatalf("aliyun_oss should use BucketLookupDNS, got %v", got)
	}
	if got := ResolveBucketLookup("tencent_cos", false); got != minio.BucketLookupDNS {
		t.Fatalf("tencent_cos should use BucketLookupDNS, got %v", got)
	}
	if got := ResolveBucketLookup("rustfs", false); got != minio.BucketLookupPath {
		t.Fatalf("rustfs should use BucketLookupPath, got %v", got)
	}
	if got := ResolveBucketLookup("aliyun_oss", true); got != minio.BucketLookupPath {
		t.Fatalf("forcePathStyle=true must override to BucketLookupPath, got %v", got)
	}
	if got := ResolveBucketLookup("s3", false); got != minio.BucketLookupAuto {
		t.Fatalf("generic s3 should use BucketLookupAuto, got %v", got)
	}
}

func TestValidateObjectStorageConfigSecurity(t *testing.T) {
	cases := []struct {
		name    string
		cfg     ObjectStorageConfig
		wantErr bool
	}{
		{
			name:    "block path_prefix traversal",
			cfg:     ObjectStorageConfig{Provider: "local", PathPrefix: "../escape"},
			wantErr: true,
		},
		{
			name:    "block absolute path_prefix",
			cfg:     ObjectStorageConfig{Provider: "local", PathPrefix: "/etc"},
			wantErr: true,
		},
		{
			name:    "block javascript console_url XSS",
			cfg:     ObjectStorageConfig{Provider: "local", ConsoleURL: "javascript:alert(1)"},
			wantErr: true,
		},
		{
			name:    "block local_root outside allowed jail",
			cfg:     ObjectStorageConfig{Provider: "local", LocalRoot: "/etc"},
			wantErr: true,
		},
		{
			name:    "block relative local_root",
			cfg:     ObjectStorageConfig{Provider: "local", LocalRoot: "relative/dir"},
			wantErr: true,
		},
		{
			name:    "allow local_root inside /tmp/corpdock",
			cfg:     ObjectStorageConfig{Provider: "local", LocalRoot: "/tmp/corpdock/unit-test", ConsoleURL: "http://localhost:9001"},
			wantErr: false,
		},
		{
			name:    "allow built-in rustfs compose endpoint",
			cfg:     ObjectStorageConfig{Provider: "rustfs", Endpoint: "rustfs:9000", Bucket: "corpdock"},
			wantErr: false,
		},
		{
			name:    "block AWS metadata SSRF endpoint",
			cfg:     ObjectStorageConfig{Provider: "s3", Endpoint: "169.254.169.254", UseSSL: false},
			wantErr: true,
		},
		{
			name:    "block Aliyun metadata SSRF endpoint",
			cfg:     ObjectStorageConfig{Provider: "aliyun_oss", Endpoint: "100.100.100.200", UseSSL: false},
			wantErr: true,
		},
		{
			name:    "block malformed endpoint with userinfo",
			cfg:     ObjectStorageConfig{Provider: "s3", Endpoint: "evil@s3.amazonaws.com", UseSSL: true},
			wantErr: true,
		},
		{
			name:    "block empty s3 endpoint",
			cfg:     ObjectStorageConfig{Provider: "s3", Endpoint: "   "},
			wantErr: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateObjectStorageConfig(tc.cfg, "rustfs:9000", "/tmp/corpdock-objects")
			if tc.wantErr && err == nil {
				t.Fatalf("expected error for %+v, got nil", tc.cfg)
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("unexpected error for %+v: %v", tc.cfg, err)
			}
		})
	}
}

func TestLocalAndDynamicObjectStoreLifecycle(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()

	// Exercise DynamicObjectStore backed by LocalObjectStore (store=nil falls back cleanly)
	dyn := NewDynamicObjectStore(ctx, config.Config{
		StorageProvider: "local",
		LocalObjectRoot: tmpDir,
	}, nil, nil)

	if dyn.Provider() != "local" {
		t.Fatalf("expected local provider, got %q", dyn.Provider())
	}
	if !strings.Contains(dyn.Name(), tmpDir) {
		t.Fatalf("expected Name() to contain temp dir, got %q", dyn.Name())
	}
	if err := dyn.HealthCheck(ctx); err != nil {
		t.Fatalf("HealthCheck failed: %v", err)
	}

	// Put two objects under different prefixes
	meta1, err := dyn.Put(ctx, "kb/doc1/report.md", strings.NewReader("# Q4 Summary"), 12, "text/markdown")
	if err != nil {
		t.Fatalf("Put report.md failed: %v", err)
	}
	if meta1.Key != "kb/doc1/report.md" || meta1.Size != 12 {
		t.Fatalf("unexpected meta1: %+v", meta1)
	}
	if _, err := dyn.Put(ctx, "artifacts/s1/chart.csv", bytes.NewReader([]byte("a,b\n1,2\n")), 8, ""); err != nil {
		t.Fatalf("Put chart.csv failed: %v", err)
	}

	// Reject traversal keys on Put/Get/Stat/Delete
	if _, err := dyn.Put(ctx, "../../etc/passwd", strings.NewReader("nope"), 4, "text/plain"); err == nil {
		t.Fatal("expected traversal key to fail on Put")
	}

	// Stat & Get round-trip
	st, err := dyn.Stat(ctx, "kb/doc1/report.md")
	if err != nil || st.Size != 12 {
		t.Fatalf("Stat failed: meta=%+v err=%v", st, err)
	}
	rc, gMeta, err := dyn.Get(ctx, "kb/doc1/report.md")
	if err != nil {
		t.Fatalf("Get failed: %v", err)
	}
	body, _ := io.ReadAll(rc)
	_ = rc.Close()
	if string(body) != "# Q4 Summary" || gMeta.Key != "kb/doc1/report.md" {
		t.Fatalf("Get content mismatch: %q meta=%+v", string(body), gMeta)
	}

	// Prefix List & maxKeys cap
	kbList, err := dyn.List(ctx, "kb/", 10)
	if err != nil || len(kbList) != 1 || kbList[0].Key != "kb/doc1/report.md" {
		t.Fatalf("unexpected kb/ list: %+v err=%v", kbList, err)
	}
	capped, err := dyn.List(ctx, "", 1)
	if err != nil || len(capped) != 1 {
		t.Fatalf("expected maxKeys=1 cap, got %d err=%v", len(capped), err)
	}

	// Delete & idempotent re-delete
	if err := dyn.Delete(ctx, "kb/doc1/report.md"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	if err := dyn.Delete(ctx, "kb/doc1/report.md"); err != nil {
		t.Fatalf("idempotent Delete should not fail: %v", err)
	}

	// Verify S3ObjectStore prefix helper & NormalizeS3Endpoint
	s3s, err := NewS3ObjectStore(ObjectStorageConfig{
		Provider:   "rustfs",
		Endpoint:   "http://rustfs:9000/",
		Bucket:     "corpdock",
		PathPrefix: "/tenant-a/",
		AccessKey:  "ak",
	}, "sk")
	if err != nil {
		t.Fatalf("NewS3ObjectStore failed: %v", err)
	}
	fk, err := s3s.fullKey("docs/a.pdf")
	if err != nil || fk != "tenant-a/docs/a.pdf" {
		t.Fatalf("unexpected fullKey: %q err=%v", fk, err)
	}
	if stripped := s3s.stripPrefix(fk); stripped != "docs/a.pdf" {
		t.Fatalf("unexpected stripPrefix: %q", stripped)
	}
	if s3s.Provider() != "rustfs" || !strings.Contains(s3s.Name(), "corpdock") {
		t.Fatalf("unexpected S3ObjectStore metadata: %s / %s", s3s.Provider(), s3s.Name())
	}
}

func TestValidateReadOnlySQLHardening(t *testing.T) {
	// MaskDSN both URL and KV formats
	if got := MaskDSN("postgres://admin:supersecret@db.internal:5432/erp?sslmode=disable"); strings.Contains(got, "supersecret") || !strings.Contains(got, "****") {
		t.Fatalf("MaskDSN URL leaked password: %s", got)
	}
	if got := MaskDSN("host=db.internal user=ro password=my_pw dbname=erp"); strings.Contains(got, "my_pw") || !strings.Contains(got, "password=****") {
		t.Fatalf("MaskDSN KV leaked password: %s", got)
	}

	allowed := []string{"orders", "customers"}
	cases := []struct {
		name    string
		sql     string
		tables  []string
		wantErr bool
	}{
		{
			name:    "allow CTE referencing whitelisted tables",
			sql:     "WITH recent AS (SELECT id, customer_id FROM orders WHERE status = 'deleted''s_ok') SELECT r.id FROM recent r JOIN public.customers c ON c.id = r.customer_id;",
			tables:  allowed,
			wantErr: false,
		},
		{
			name:    "allow comment mentioning DROP without executing it",
			sql:     "/* DROP TABLE orders */ SELECT count(*) FROM orders -- DELETE FROM orders",
			tables:  allowed,
			wantErr: false,
		},
		{
			name:    "block stacked query injection",
			sql:     "SELECT 1 FROM orders; DROP TABLE orders",
			tables:  allowed,
			wantErr: true,
		},
		{
			name:    "block PG_SLEEP DoS function",
			sql:     "SELECT pg_sleep(10) FROM orders",
			tables:  allowed,
			wantErr: true,
		},
		{
			name:    "block PG_READ_FILE exfiltration",
			sql:     "SELECT pg_read_file('/etc/passwd')",
			tables:  nil,
			wantErr: true,
		},
		{
			name:    "block unauthorized table outside whitelist",
			sql:     "SELECT * FROM orders JOIN hr_salaries s ON s.id = orders.id",
			tables:  allowed,
			wantErr: true,
		},
		{
			name:    "block SELECT INTO table creation",
			sql:     "SELECT * INTO temp_dump FROM orders",
			tables:  allowed,
			wantErr: true,
		},
		{
			name:    "block non-readonly verb",
			sql:     "UPDATE orders SET total = 0",
			tables:  allowed,
			wantErr: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ValidateReadOnlySQL(tc.sql, tc.tables)
			if tc.wantErr && err == nil {
				t.Fatalf("expected SQL rejection for: %s", tc.sql)
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("unexpected SQL error for %s: %v", tc.sql, err)
			}
		})
	}
}
