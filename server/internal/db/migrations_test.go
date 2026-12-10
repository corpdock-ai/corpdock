package db

import (
	"io/fs"
	"sort"
	"strings"
	"testing"
)

func TestEmbeddedMigrationsOrdered(t *testing.T) {
	entries, err := fs.Glob(migrationsFS, "migrations/*.sql")
	if err != nil {
		t.Fatalf("glob migrations failed: %v", err)
	}
	sort.Strings(entries)
	if len(entries) < 14 {
		t.Fatalf("expected at least 14 embedded SQL migrations, got %d (%v)", len(entries), entries)
	}
	if !strings.HasSuffix(entries[0], "001_init.sql") {
		t.Fatalf("first migration must be 001_init.sql, got %s", entries[0])
	}
	if !strings.HasSuffix(entries[len(entries)-1], "014_hot_query_indexes.sql") {
		t.Fatalf("latest migration must be 014_hot_query_indexes.sql, got %s", entries[len(entries)-1])
	}
}
