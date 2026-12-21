package drivers

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestSyncArtifactsPreservesDistinctFilenamesAndLegacyLinks(t *testing.T) {
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CORPDOCK_TEST_DATABASE_URL to an isolated migrated test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	sessionID := "qa-artifacts-" + uuid.NewString()[:8]
	if _, err := pool.Exec(ctx, "INSERT INTO sessions(id, title) VALUES ($1, 'artifact identity regression')", sessionID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := pool.Exec(context.Background(), "DELETE FROM sessions WHERE id=$1", sessionID); err != nil {
			t.Error(err)
		}
	}()
	sandbox := &DockerSandbox{workspaceRoot: t.TempDir(), lastActiveAt: make(map[string]time.Time)}
	workspace, err := sandbox.ensureWorkspace(sessionID)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{"销售报告.docx", "财务报告.docx", "legacy.txt"}
	for _, name := range names {
		if err := os.WriteFile(filepath.Join(workspace, "outputs", name), []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	legacyID := "art-" + sanitizeID(sessionID) + "-" + sanitizeID("legacy.txt")
	if _, err := pool.Exec(ctx, `INSERT INTO artifacts(id,session_id,filename,rel_path)
		VALUES($1,$2,'legacy.txt','outputs/legacy.txt')`, legacyID, sessionID); err != nil {
		t.Fatal(err)
	}
	legacyChineseID := "art-" + sanitizeID(sessionID) + "-" + sanitizeID("销售报告.docx")
	if _, err := pool.Exec(ctx, `INSERT INTO artifacts(id,session_id,filename,rel_path)
		VALUES($1,$2,'销售报告.docx','outputs/销售报告.docx')`, legacyChineseID, sessionID); err != nil {
		t.Fatal(err)
	}
	store := NewLocalObjectStore(t.TempDir())
	engine := &EinoAgentEngine{store: &db.Store{Pool: pool}, sandbox: sandbox, objectStore: store}
	emit := func(core.EventType, string, map[string]any) {}
	first := engine.syncArtifacts(ctx, sessionID, nil, emit)
	second := engine.syncArtifacts(ctx, sessionID, nil, emit)
	if len(first) != len(names) || len(second) != len(names) {
		t.Fatalf("expected three artifacts on both syncs, got %d and %d", len(first), len(second))
	}
	rows, err := pool.Query(ctx, "SELECT id,filename,object_key FROM artifacts WHERE session_id=$1 ORDER BY filename", sessionID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var id, name, key string
		if err := rows.Scan(&id, &name, &key); err != nil {
			t.Fatal(err)
		}
		count++
		if name == "legacy.txt" && id != legacyID {
			t.Errorf("legacy ID changed: %s", id)
		}
		if name == "销售报告.docx" && id != legacyChineseID {
			t.Errorf("legacy Chinese artifact ID changed: %s", id)
		}
		if name == "财务报告.docx" && id == legacyChineseID {
			t.Error("new Chinese artifact reused another file's legacy ID")
		}
		rc, _, err := store.Get(ctx, key)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(rc)
		rc.Close()
		if err != nil || string(raw) != name {
			t.Errorf("artifact %q retrieved %q (%v)", name, raw, err)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if count != len(names) {
		t.Fatalf("expected %d persisted artifacts, got %d", len(names), count)
	}
}

func TestSandboxArtifactIDPreservesOriginalIdentity(t *testing.T) {
	long := strings.Repeat("a", 48)
	inputs := [][2]string{
		{"session", "outputs/销售报告.docx"},
		{"session", "outputs/财务报告.docx"},
		{"session", "outputs/file.txt"},
		{"session", "outputs/filetxt"},
		{"session", "outputs/" + long + "a.txt"},
		{"session", "outputs/" + long + "b.txt"},
		{"session.", "outputs/file.txt"},
	}
	seen := map[string]bool{}
	for _, input := range inputs {
		id := sandboxArtifactID(input[0], input[1])
		if seen[id] {
			t.Fatalf("duplicate artifact ID for %q: %s", input, id)
		}
		if sandboxArtifactID(input[0], input[1]) != id {
			t.Fatalf("unstable artifact ID for %q", input)
		}
		seen[id] = true
	}
}
