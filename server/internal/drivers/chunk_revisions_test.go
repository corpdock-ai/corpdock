package drivers

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type revisionTestEmbedding struct {
	calls int
	fail  bool
}

func (e *revisionTestEmbedding) Name() string    { return "revision-test" }
func (e *revisionTestEmbedding) Dimensions() int { return 1024 }
func (e *revisionTestEmbedding) Embed(_ context.Context, texts []string) ([][]float32, error) {
	e.calls++
	if e.fail {
		return nil, errors.New("embedding unavailable")
	}
	vector := make([]float32, 1024)
	vector[0] = float32(len(texts[0]))
	return [][]float32{vector}, nil
}

func TestChunkRevisionRoundTrip(t *testing.T) {
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CORPDOCK_TEST_DATABASE_URL to a PostgreSQL instance with pgvector")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := "chunk_revision_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{schema}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = admin.Exec(context.Background(), "DROP SCHEMA "+pgx.Identifier{schema}.Sanitize()+" CASCADE")
	}()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `
		CREATE TABLE kb_chunks (id TEXT PRIMARY KEY, kb_id TEXT NOT NULL, content TEXT NOT NULL,
			enabled BOOLEAN NOT NULL, chunk_type TEXT, context_header TEXT, embedding vector(1024));
		INSERT INTO kb_chunks(id,kb_id,content,enabled,chunk_type,context_header)
		VALUES ('a','kb','original',TRUE,'text','section'), ('b','kb','untouched',TRUE,'text','');
	`); err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile("../db/migrations/029_kb_chunk_revisions.sql")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err := pool.Exec(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
	}
	embedding := &revisionTestEmbedding{}
	engine := NewPGKnowledgeEngine(&db.Store{Pool: pool}, embedding)
	str := func(v string) *string { return &v }
	boolean := func(v bool) *bool { return &v }
	edit := func(request ChunkEdit) (bool, error) {
		return engine.EditChunkWithRevision(ctx, "kb", "a", request, "editor", "Editor")
	}
	assertState := func(content string, enabled bool, revisions int, firstDimension float32) {
		t.Helper()
		var gotContent string
		var gotEnabled bool
		var count int
		var first float32
		if err := pool.QueryRow(ctx, `
			SELECT content,enabled,(SELECT COUNT(*) FROM kb_chunk_revisions WHERE chunk_id='a'),
			       (embedding::real[])[1] FROM kb_chunks WHERE id='a'
		`).Scan(&gotContent, &gotEnabled, &count, &first); err != nil {
			t.Fatal(err)
		}
		if gotContent != content || gotEnabled != enabled || count != revisions || first != firstDimension {
			t.Fatalf("state = %q, %v, %d revisions, vector %v", gotContent, gotEnabled, count, first)
		}
	}
	if changed, err := edit(ChunkEdit{Content: str("revised"), ExpectedContent: str("original")}); err != nil || !changed {
		t.Fatalf("edit = %v, %v", changed, err)
	}
	assertState("revised", true, 1, float32(len("section\nrevised")))
	if changed, err := edit(ChunkEdit{Content: str("revised")}); err != nil || changed {
		t.Fatalf("repeat edit = %v, %v", changed, err)
	}
	if _, err := edit(ChunkEdit{Content: str("stale"), ExpectedContent: str("original")}); !errors.Is(err, ErrChunkConflict) {
		t.Fatalf("stale edit = %v", err)
	}
	if _, err := edit(ChunkEdit{Enabled: boolean(false)}); err != nil {
		t.Fatal(err)
	}
	assertState("revised", false, 2, float32(len("section\nrevised")))
	if embedding.calls != 1 {
		t.Fatalf("state-only change should not embed, got %d calls", embedding.calls)
	}
	var firstRevision string
	if err := pool.QueryRow(ctx, `SELECT id FROM kb_chunk_revisions WHERE chunk_id='a' AND version_num=1`).Scan(&firstRevision); err != nil {
		t.Fatal(err)
	}
	if _, err := engine.EditChunkWithRevision(ctx, "other-kb", "a", ChunkEdit{RevisionID: firstRevision}, "editor", "Editor"); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("cross-KB edit = %v", err)
	}
	embedding.fail = true
	if _, err := edit(ChunkEdit{RevisionID: firstRevision}); !errors.Is(err, ErrChunkEmbedding) {
		t.Fatalf("failed rollback = %v", err)
	}
	assertState("revised", false, 2, float32(len("section\nrevised")))
	embedding.fail = false
	if changed, err := edit(ChunkEdit{RevisionID: firstRevision}); err != nil || !changed {
		t.Fatalf("rollback = %v, %v", changed, err)
	}
	assertState("original", true, 3, float32(len("section\noriginal")))
	var otherContent string
	var otherVector bool
	if err := pool.QueryRow(ctx, `SELECT content, embedding IS NOT NULL FROM kb_chunks WHERE id='b'`).Scan(&otherContent, &otherVector); err != nil || otherContent != "untouched" || otherVector {
		t.Fatalf("unrelated chunk changed: %q, %v, %v", otherContent, otherVector, err)
	}
	var previousContent string
	if err := pool.QueryRow(ctx, `SELECT content FROM kb_chunk_revisions WHERE chunk_id='a' AND version_num=3`).Scan(&previousContent); err != nil || previousContent != "revised" {
		t.Fatalf("rollback backup = %q, %v", previousContent, err)
	}
}
