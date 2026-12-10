package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/config"
	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestIsActiveWebContentBlocksXSSVectors(t *testing.T) {
	blocked := [][2]string{
		{"image/svg+xml", "kb-images/p1.svg"},
		{"image/png", "kb-images/disguised.svg"},
		{"text/html; charset=utf-8", "uploads/page.html"},
		{"application/octet-stream", "uploads/exploit.htm"},
		{"application/javascript", "uploads/app.js"},
		{"text/xml", "uploads/feed.xml"},
		{"application/xhtml+xml", "uploads/x.xhtml"},
	}
	for _, tc := range blocked {
		if !isActiveWebContent(tc[0], tc[1]) {
			t.Errorf("isActiveWebContent(%q, %q) = false, want true", tc[0], tc[1])
		}
	}

	allowed := [][2]string{
		{"image/png", "kb-images/chart.png"},
		{"image/jpeg", "kb-images/photo.jpg"},
		{"image/webp", "kb-images/diagram.webp"},
		{"application/pdf", "kb-docs/policy.pdf"},
		{"text/plain", "kb-docs/notes.txt"},
	}
	for _, tc := range allowed {
		if isActiveWebContent(tc[0], tc[1]) {
			t.Errorf("isActiveWebContent(%q, %q) = true, want false", tc[0], tc[1])
		}
	}
}

func TestValidateObjectStorageConfigSSRFAndBoundary(t *testing.T) {
	validCases := []drivers.ObjectStorageConfig{
		{Provider: "rustfs", Endpoint: "rustfs:9000", Bucket: "corpdock", ConsoleURL: "http://127.0.0.1:9001"},
		{Provider: "aliyun_oss", Endpoint: "oss-cn-hangzhou.aliyuncs.com", UseSSL: true, Bucket: "corp-prod"},
		{Provider: "local", LocalRoot: "/tmp/corpdock-objects/tenant-a"},
		{Provider: "local", LocalRoot: "/data/corpdock/storage"},
	}
	for _, cfg := range validCases {
		if err := drivers.ValidateObjectStorageConfig(cfg, "rustfs:9000", "/tmp/corpdock-objects"); err != nil {
			t.Errorf("expected valid config %+v, got error: %v", cfg, err)
		}
	}

	invalidCases := []struct {
		name string
		cfg  drivers.ObjectStorageConfig
	}{
		{"aws-metadata-ssrf", drivers.ObjectStorageConfig{Provider: "s3", Endpoint: "169.254.169.254", Bucket: "b"}},
		{"aliyun-metadata-ssrf", drivers.ObjectStorageConfig{Provider: "aliyun_oss", Endpoint: "100.100.100.200", Bucket: "b"}},
		{"gcp-metadata-ssrf", drivers.ObjectStorageConfig{Provider: "s3", Endpoint: "metadata.google.internal", Bucket: "b"}},
		{"cloud-targeting-postgres", drivers.ObjectStorageConfig{Provider: "s3", Endpoint: "postgres:5432", Bucket: "b"}},
		{"cloud-targeting-rustfs", drivers.ObjectStorageConfig{Provider: "aliyun_oss", Endpoint: "rustfs:9000", Bucket: "b"}},
		{"rustfs-targeting-metadata", drivers.ObjectStorageConfig{Provider: "rustfs", Endpoint: "169.254.169.254", Bucket: "b"}},
		{"local-root-etc", drivers.ObjectStorageConfig{Provider: "local", LocalRoot: "/etc"}},
		{"local-root-slash", drivers.ObjectStorageConfig{Provider: "local", LocalRoot: "/"}},
		{"local-root-traversal", drivers.ObjectStorageConfig{Provider: "local", LocalRoot: "/tmp/corpdock-objects/../../etc"}},
		{"console-url-javascript", drivers.ObjectStorageConfig{Provider: "rustfs", Endpoint: "rustfs:9000", ConsoleURL: "javascript:alert(1)"}},
		{"path-prefix-traversal", drivers.ObjectStorageConfig{Provider: "rustfs", Endpoint: "rustfs:9000", PathPrefix: "../escape"}},
	}
	for _, tc := range invalidCases {
		if err := drivers.ValidateObjectStorageConfig(tc.cfg, "rustfs:9000", "/tmp/corpdock-objects"); err == nil {
			t.Errorf("case %s: expected error for %+v, got nil", tc.name, tc.cfg)
		}
	}
}

func TestHandleDownloadStorageObjectNeutralizesSVGStoredXSS(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()
	ds := drivers.NewDynamicObjectStore(ctx, config.Config{
		StorageProvider: "local",
		LocalObjectRoot: tmpDir,
	}, nil, nil)
	s := &Server{
		registry: &core.Registry{Storage: ds},
	}

	// Put both a benign PNG and an active SVG payload into kb-images/
	if _, err := ds.Put(ctx, "kb-images/safe.png", strings.NewReader("\x89PNG\r\n\x1a\nfake"), 12, "image/png"); err != nil {
		t.Fatal(err)
	}
	if _, err := ds.Put(ctx, "kb-images/evil.svg", strings.NewReader(`<svg onload="alert(1)"></svg>`), 29, "image/svg+xml"); err != nil {
		t.Fatal(err)
	}

	// 1) PNG with inline=1 stays inline image/png with nosniff + sandbox CSP
	recPNG := httptest.NewRecorder()
	s.handleDownloadStorageObject(recPNG, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=kb-images/safe.png&inline=1", nil))
	if recPNG.Code != http.StatusOK {
		t.Fatalf("PNG status = %d, want 200", recPNG.Code)
	}
	if recPNG.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff header on PNG")
	}
	if !strings.Contains(recPNG.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatalf("missing sandbox CSP header on PNG")
	}
	if recPNG.Header().Get("Content-Disposition") != "" {
		t.Fatalf("benign inline PNG should not force attachment, got %q", recPNG.Header().Get("Content-Disposition"))
	}

	// 2) SVG with inline=1 MUST be downgraded to octet-stream + attachment so XSS cannot execute
	recSVG := httptest.NewRecorder()
	s.handleDownloadStorageObject(recSVG, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=kb-images/evil.svg&inline=1", nil))
	if recSVG.Code != http.StatusOK {
		t.Fatalf("SVG status = %d, want 200", recSVG.Code)
	}
	if ct := recSVG.Header().Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("SVG Content-Type = %q, want application/octet-stream", ct)
	}
	if cd := recSVG.Header().Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment;") {
		t.Fatalf("SVG Content-Disposition = %q, want attachment", cd)
	}

	// 3) Delete traversal payload MUST fail with 400
	recDel := httptest.NewRecorder()
	s.handleDeleteStorageObject(recDel, httptest.NewRequest(http.MethodDelete, "/api/v1/storage/objects?key=../../etc/passwd", nil))
	if recDel.Code != http.StatusBadRequest {
		t.Fatalf("delete traversal status = %d, want 400", recDel.Code)
	}

	// 4) Test storage endpoint SSRF MUST fail with 400
	recTest := httptest.NewRecorder()
	reqTest := httptest.NewRequest(http.MethodPost, "/api/v1/storage/test", strings.NewReader(`{"provider":"s3","endpoint":"169.254.169.254","bucket":"b"}`))
	s.handleTestStorage(recTest, reqTest)
	if recTest.Code != http.StatusBadRequest {
		t.Fatalf("storage test SSRF status = %d, want 400 (body=%s)", recTest.Code, recTest.Body.String())
	}
}
