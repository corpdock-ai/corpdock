package api

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBuildComplianceEvidenceZipChecksums(t *testing.T) {
	now := time.Date(2026, 12, 13, 18, 15, 0, 0, time.UTC)
	entries := []evidenceEntry{
		{Name: "01-ai-compliance-report.md", Data: []byte("# Report\nScore: 88/100\n")},
		{Name: "02-audit-log-30d.csv", Data: []byte("\xef\xbb\xbfid,action\n1,login\n")},
	}
	raw, err := buildComplianceEvidenceZip(entries, now)
	if err != nil {
		t.Fatalf("buildComplianceEvidenceZip failed: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("zip.NewReader failed: %v", err)
	}
	if len(zr.File) != 3 {
		t.Fatalf("expected 3 zip files (2 entries + SHA256SUMS.txt), got %d", len(zr.File))
	}
	files := map[string][]byte{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open %s failed: %v", f.Name, err)
		}
		b, _ := io.ReadAll(rc)
		_ = rc.Close()
		files[f.Name] = b
	}
	manifest := string(files["SHA256SUMS.txt"])
	for _, e := range entries {
		sum := sha256.Sum256(e.Data)
		expected := hex.EncodeToString(sum[:]) + "  " + e.Name
		if !strings.Contains(manifest, expected) {
			t.Fatalf("expected SHA256SUMS.txt to contain %q, got:\n%s", expected, manifest)
		}
	}
}

func TestDownloadCompliancePackRBAC(t *testing.T) {
	srv := &Server{}
	for _, role := range []string{"member", "dept_admin"} {
		p := RequestPrincipal{UserID: "u-1", Role: role, DepartmentID: "dept-sales"}
		ok, reqRole, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/security/compliance-pack", p)
		if ok || reqRole != "super_admin" {
			t.Fatalf("expected role=%s blocked on compliance-pack, got ok=%v reqRole=%s", role, ok, reqRole)
		}
		ctx := context.WithValue(context.Background(), principalCtxKey{}, p)
		req := httptest.NewRequest(http.MethodGet, "/api/v1/security/compliance-pack", nil).WithContext(ctx)
		rec := httptest.NewRecorder()
		srv.handleDownloadCompliancePack(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for role=%s, got %d", role, rec.Code)
		}
	}
}

func TestBatchZipArtifactsValidation(t *testing.T) {
	srv := &Server{}
	ctx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-admin", Role: "super_admin"})

	// Empty list -> 400
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/artifacts/batch-zip", strings.NewReader(`{"artifact_ids":[]}`)).WithContext(ctx)
	rec1 := httptest.NewRecorder()
	srv.handleBatchZipArtifacts(rec1, req1)
	if rec1.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty artifact_ids, got %d", rec1.Code)
	}

	// >50 IDs -> 400
	ids := make([]string, 55)
	for i := range ids {
		ids[i] = `"art-` + string(rune('a'+i%26)) + `-` + string(rune('0'+i/10)) + string(rune('0'+i%10)) + `"`
	}
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/artifacts/batch-zip", strings.NewReader(`{"artifact_ids":[`+strings.Join(ids, ",")+`]}`)).WithContext(ctx)
	rec2 := httptest.NewRecorder()
	srv.handleBatchZipArtifacts(rec2, req2)
	if rec2.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >50 artifact_ids, got %d", rec2.Code)
	}
}
