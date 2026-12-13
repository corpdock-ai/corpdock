package db

import (
	"io/fs"
	"regexp"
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
	if len(entries) < 18 {
		t.Fatalf("expected at least 18 embedded SQL migrations, got %d (%v)", len(entries), entries)
	}
	if !strings.HasSuffix(entries[0], "001_init.sql") {
		t.Fatalf("first migration must be 001_init.sql, got %s", entries[0])
	}
	if !strings.HasSuffix(entries[len(entries)-1], "018_agent_runtime_hitl_context.sql") {
		t.Fatalf("latest migration must be 018_agent_runtime_hitl_context.sql, got %s", entries[len(entries)-1])
	}
}

func TestEmbeddedMigrationsIdempotentDDL(t *testing.T) {
	entries, err := fs.Glob(migrationsFS, "migrations/*.sql")
	if err != nil {
		t.Fatalf("glob migrations failed: %v", err)
	}
	reCreateTable := regexp.MustCompile(`(?i)^CREATE\s+TABLE\s+`)
	reCreateIndex := regexp.MustCompile(`(?i)^CREATE\s+(?:UNIQUE\s+)?INDEX\s+`)
	reCreateExt := regexp.MustCompile(`(?i)^CREATE\s+EXTENSION\s+`)
	reAddCol := regexp.MustCompile(`(?i)\bADD\s+COLUMN\s+`)
	reIfNotExists := regexp.MustCompile(`(?i)\bIF\s+NOT\s+EXISTS\b`)

	for _, name := range entries {
		raw, err := fs.ReadFile(migrationsFS, name)
		if err != nil {
			t.Fatalf("read %s failed: %v", name, err)
		}
		for idx, line := range strings.Split(string(raw), "\n") {
			s := strings.TrimSpace(line)
			if s == "" || strings.HasPrefix(s, "--") {
				continue
			}
			if (reCreateTable.MatchString(s) || reCreateIndex.MatchString(s) || reCreateExt.MatchString(s) || reAddCol.MatchString(s)) &&
				!reIfNotExists.MatchString(s) {
				t.Errorf("%s:%d uses non-idempotent DDL without IF NOT EXISTS: %s", name, idx+1, s)
			}
		}
	}
}
