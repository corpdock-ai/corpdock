package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/config"
)

func TestIsPublicInlineStorageKey(t *testing.T) {
	allowed := []string{
		"kb-images/doc-123/figure-1.png",
		"chat-images/sess-abc/123456_photo.webp",
	}
	for _, k := range allowed {
		if !isPublicInlineStorageKey(k) {
			t.Fatalf("expected inline image key %q to be public-inline safe", k)
		}
	}

	blocked := []string{
		"",
		"artifacts/sess-1/salary.xlsx",
		"wiki/code-repos/wiki-1/private.zip",
		"wiki/exports/wiki-1/export.zip",
		"kb-docs/kb-finance/secret.pdf",
		"uploads/payroll.csv",
		"kb-images/../artifacts/secret.xlsx",
		"chat-images/../../etc/passwd",
		"kb-images\\..\\artifacts\\secret.xlsx",
		"kb-images/doc-1/img.png\r\nX-Inject: 1",
	}
	for _, k := range blocked {
		if isPublicInlineStorageKey(k) {
			t.Fatalf("expected sensitive/traversal key %q to be BLOCKED from public inline access", k)
		}
	}
}

func TestStorageDownloadAndObjectsRBACGuard(t *testing.T) {
	srvReq := &Server{cfg: config.Config{MasterKey: "k-storage-sec", AuthMode: "required"}}
	h := srvReq.withAuthPrincipal(srvReq.withRBACPolicyGuard(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})))

	// 1. Inline kb-images/ and generated-images/ with inline=1 work without JWT (for <img> tags in Markdown)
	recImg := httptest.NewRecorder()
	h.ServeHTTP(recImg, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=kb-images/doc-1/p1.png&inline=1", nil))
	if recImg.Code != http.StatusOK {
		t.Fatalf("expected 200 for inline kb-images download, got %d", recImg.Code)
	}
	recGen := httptest.NewRecorder()
	h.ServeHTTP(recGen, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=generated-images/sess-1/poster.png&inline=1", nil))
	if recGen.Code != http.StatusOK {
		t.Fatalf("expected 200 for inline generated-images download, got %d", recGen.Code)
	}

	// 2. Private artifacts/ download MUST be 401 without JWT in required mode
	recPriv := httptest.NewRecorder()
	h.ServeHTTP(recPriv, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=artifacts/sess-1/secret.xlsx&inline=1", nil))
	if recPriv.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated artifacts/ storage download, got %d", recPriv.Code)
	}

	// 3. Traversal payload disguised under kb-images/ MUST be 401
	recTrav := httptest.NewRecorder()
	h.ServeHTTP(recTrav, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=kb-images/../artifacts/secret.xlsx&inline=1", nil))
	if recTrav.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for path traversal storage download, got %d", recTrav.Code)
	}

	// 4. Missing inline=1 requires auth even for kb-images/ (attachment downloads require admin)
	recNoInline := httptest.NewRecorder()
	h.ServeHTTP(recNoInline, httptest.NewRequest(http.MethodGet, "/api/v1/storage/download?key=kb-images/doc-1/p1.png", nil))
	if recNoInline.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for non-inline storage download without auth, got %d", recNoInline.Code)
	}

	// 5. EvaluateRouteRBAC blocks member & dept_admin from listing or downloading private storage objects
	member := RequestPrincipal{UserID: "user-fin1", Role: "member", DeptChain: []string{"dept-fin", "dept-root"}}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", Role: "dept_admin", DeptChain: []string{"dept-sales", "dept-root"}}
	superAdmin := RequestPrincipal{UserID: "user-admin", Role: "super_admin", DeptChain: []string{"dept-root"}}

	for _, path := range []string{"/api/v1/storage/objects", "/api/v1/storage/download"} {
		if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, path, member); ok {
			t.Fatalf("member should be forbidden on GET %s", path)
		}
		if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, path, deptAdmin); ok {
			t.Fatalf("dept_admin should be forbidden on GET %s", path)
		}
		if ok, _, _ := EvaluateRouteRBAC(http.MethodGet, path, superAdmin); !ok {
			t.Fatalf("super_admin should be allowed on GET %s", path)
		}
	}
}
