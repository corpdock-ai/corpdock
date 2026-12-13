package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSignPrincipalTokenWithVersionAndValidation(t *testing.T) {
	const secret = "unit-test-master-key-32-bytes-ok"

	tokV1, err := SignPrincipalToken(secret, "user-sales1", "dept_admin", "dept-sales", time.Hour)
	if err != nil {
		t.Fatalf("SignPrincipalToken failed: %v", err)
	}
	c1, err := VerifyPrincipalToken(secret, tokV1)
	if err != nil {
		t.Fatalf("VerifyPrincipalToken failed: %v", err)
	}
	if c1.Tv != 1 {
		t.Fatalf("expected default token version 1, got %d", c1.Tv)
	}
	if !IsTokenVersionValid(c1.Tv, 1) {
		t.Fatal("expected v1 token valid when current version is 1")
	}
	if IsTokenVersionValid(c1.Tv, 2) {
		t.Fatal("expected v1 token rejected when current version bumped to 2")
	}

	tokV3, err := SignPrincipalTokenWithVersion(secret, "user-sales1", "dept_admin", "dept-sales", 3, time.Hour)
	if err != nil {
		t.Fatalf("SignPrincipalTokenWithVersion failed: %v", err)
	}
	c3, err := VerifyPrincipalToken(secret, tokV3)
	if err != nil {
		t.Fatalf("VerifyPrincipalToken(v3) failed: %v", err)
	}
	if c3.Tv != 3 || !IsTokenVersionValid(c3.Tv, 3) || IsTokenVersionValid(c3.Tv, 4) {
		t.Fatalf("unexpected v3 validation result: tv=%d", c3.Tv)
	}

	// Legacy token (tv=0) stays valid only at version 1, invalidated at version >= 2
	if !IsTokenVersionValid(0, 1) {
		t.Fatal("legacy token (tv=0) should remain valid at version 1")
	}
	if IsTokenVersionValid(0, 2) {
		t.Fatal("legacy token (tv=0) must be rejected once version >= 2")
	}
}

func TestRevokeUserSessionsRBACAndHandlers(t *testing.T) {
	// RBAC: member and dept_admin cannot force-revoke another user's sessions
	for _, role := range []string{"member", "dept_admin"} {
		allowed, reqRole, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/users/user-sales1/revoke-sessions", RequestPrincipal{
			UserID: "user-fin1", Role: role,
		})
		if allowed || reqRole != "super_admin" {
			t.Fatalf("role %s should be denied on revoke-sessions (got allowed=%v reqRole=%s)", role, allowed, reqRole)
		}
	}
	// Self-service revoke-my-sessions is allowed for all roles
	for _, role := range []string{"member", "dept_admin", "super_admin"} {
		allowed, _, _ := EvaluateRouteRBAC(http.MethodPost, "/api/v1/auth/revoke-my-sessions", RequestPrincipal{
			UserID: "user-fin1", Role: role,
		})
		if !allowed {
			t.Fatalf("role %s should be allowed on /api/v1/auth/revoke-my-sessions", role)
		}
	}

	srv := &Server{}
	// Nil-store smoke for handleRevokeUserSessions
	req := httptest.NewRequest(http.MethodPost, "/api/v1/users/user-sales1/revoke-sessions", nil)
	req.SetPathValue("id", "user-sales1")
	rec := httptest.NewRecorder()
	srv.handleRevokeUserSessions(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out["ok"] != true {
		t.Fatalf("unexpected revoke response: %s", rec.Body.String())
	}

	// Nil-store smoke for handleRevokeMySessions
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/revoke-my-sessions", nil).WithContext(
		context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{UserID: "user-fin1", Role: "member", TokenVersion: 2}),
	)
	rec2 := httptest.NewRecorder()
	srv.handleRevokeMySessions(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on self-revoke, got %d", rec2.Code)
	}
}
