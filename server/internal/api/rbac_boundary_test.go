package api

import (
	"context"
	"net/http"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestHEADRequestsUseGETPermissions(t *testing.T) {
	principals := []RequestPrincipal{
		{UserID: "member", Role: "member"},
		{UserID: "lead", Role: "dept_admin"},
		{UserID: "admin", Role: "super_admin"},
	}
	for _, p := range principals {
		for _, path := range []string{
			"/api/v1/credentials", "/api/v1/api-keys", "/api/v1/storage/objects",
			"/api/v1/enterprise/backup/export", "/api/v1/system/config-snapshot",
			"/api/v1/audit/logs", "/api/v1/billing/summary", "/metrics",
			"/api/v1/sessions", "/api/v1/health",
		} {
			want, wantRole, _ := EvaluateRouteRBAC(http.MethodGet, path, p)
			got, gotRole, _ := EvaluateRouteRBAC(http.MethodHead, path, p)
			if got != want || gotRole != wantRole {
				t.Errorf("%s %s: HEAD (%v, %s), GET (%v, %s)", p.Role, path, got, gotRole, want, wantRole)
			}
		}
	}
}

func TestSessionAccessFailsWhenOwnershipCannotBeRead(t *testing.T) {
	// Closing the pool ensures the query fails deterministically without
	// requiring a live database or using an existing user's configuration.
	pool, err := pgxpool.New(context.Background(), "postgres://test@127.0.0.1:1/test")
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	srv := &Server{store: &db.Store{Pool: pool}}
	ctx := context.WithValue(context.Background(), principalCtxKey{}, RequestPrincipal{
		UserID: "member", Role: "member",
	})
	if srv.canAccessSession(ctx, "existing-session") {
		t.Fatal("database failure must not grant session access")
	}
	srv.store.Pool = nil
	if srv.canAccessSession(ctx, "existing-session") {
		t.Fatal("missing database pool must not grant session access")
	}
}
