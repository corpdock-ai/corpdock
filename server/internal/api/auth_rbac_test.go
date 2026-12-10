package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/config"
)

func TestJWTSignAndVerify(t *testing.T) {
	tok, err := SignPrincipalToken("test-master-secret", "user-sales1", "dept_admin", "dept-sales", time.Hour)
	if err != nil {
		t.Fatalf("sign failed: %v", err)
	}
	claims, err := VerifyPrincipalToken("test-master-secret", tok)
	if err != nil {
		t.Fatalf("verify failed: %v", err)
	}
	if claims.Sub != "user-sales1" || claims.Role != "dept_admin" || claims.Dept != "dept-sales" {
		t.Fatalf("unexpected claims: %+v", claims)
	}

	// Wrong secret must fail
	if _, err := VerifyPrincipalToken("wrong-secret", tok); err == nil {
		t.Fatalf("expected signature failure with wrong secret")
	}

	// Expired token must fail
	expiredTok, err := SignPrincipalToken("test-master-secret", "user-sales1", "dept_admin", "dept-sales", -2*time.Second)
	if err != nil {
		t.Fatalf("sign expired failed: %v", err)
	}
	if _, err := VerifyPrincipalToken("test-master-secret", expiredTok); err == nil {
		t.Fatalf("expected expired token rejection")
	}
}

func TestWithAuthPrincipal_RequiredVsOptional(t *testing.T) {
	// Required mode rejects missing token with 401
	srvReq := &Server{cfg: config.Config{MasterKey: "k-123", AuthMode: "required"}}
	hReq := srvReq.withAuthPrincipal(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := PrincipalFromContext(r.Context())
		writeJSON(w, http.StatusOK, map[string]string{"uid": p.UserID})
	}))

	rec := httptest.NewRecorder()
	hReq.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/agents", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 in required mode without token, got %d", rec.Code)
	}

	// Public /api/v1/health passes in required mode
	recHealth := httptest.NewRecorder()
	hReq.ServeHTTP(recHealth, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if recHealth.Code != http.StatusOK {
		t.Fatalf("expected 200 on health in required mode, got %d", recHealth.Code)
	}

	// Artifact downloads MUST NOT bypass authentication (prevents cross-user IDOR)
	recArt := httptest.NewRecorder()
	hReq.ServeHTTP(recArt, httptest.NewRequest(http.MethodGet, "/api/v1/artifacts/art-secret01/download", nil))
	if recArt.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated artifact download in required mode, got %d", recArt.Code)
	}

	// Valid JWT succeeds in required mode
	tok, _ := SignPrincipalToken("k-123", "user-fin1", "member", "dept-fin", time.Hour)
	reqWithTok := httptest.NewRequest(http.MethodGet, "/api/v1/agents", nil)
	reqWithTok.Header.Set("Authorization", "Bearer "+tok)
	recTok := httptest.NewRecorder()
	hReq.ServeHTTP(recTok, reqWithTok)
	if recTok.Code != http.StatusOK {
		t.Fatalf("expected 200 with valid JWT, got %d (%s)", recTok.Code, recTok.Body.String())
	}

	// Optional mode honors X-CorpDock-User-ID header
	srvOpt := &Server{cfg: config.Config{MasterKey: "k-123", AuthMode: "optional"}}
	var resolvedUser string
	hOpt := srvOpt.withAuthPrincipal(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		resolvedUser = PrincipalFromContext(r.Context()).UserID
		w.WriteHeader(http.StatusOK)
	}))
	reqHdr := httptest.NewRequest(http.MethodGet, "/api/v1/knowledge-bases", nil)
	reqHdr.Header.Set("X-CorpDock-User-ID", "user-sales1")
	recOpt := httptest.NewRecorder()
	hOpt.ServeHTTP(recOpt, reqHdr)
	if recOpt.Code != http.StatusOK || resolvedUser != "user-sales1" {
		t.Fatalf("expected 200 & user-sales1, got code=%d uid=%s", recOpt.Code, resolvedUser)
	}
}
