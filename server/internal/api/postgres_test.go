package api

import (
	"os"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A one-connection pool both isolates the fixture in temporary tables and
// catches handlers that acquire a second connection while still reading rows.
func temporaryPostgresServer(t testing.TB, fixture string) *Server {
	t.Helper()
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CORPDOCK_TEST_DATABASE_URL to run PostgreSQL integration tests")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 1
	cfg.ConnConfig.RuntimeParams["search_path"] = "pg_temp"
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(t.Context(), fixture); err != nil {
		t.Fatal(err)
	}
	return &Server{store: &db.Store{Pool: pool}}
}
