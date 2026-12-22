package db

import (
	"io/fs"
	"regexp"
	"slices"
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
	if len(entries) < 33 {
		t.Fatalf("expected at least 33 embedded SQL migrations, got %d (%v)", len(entries), entries)
	}
	if !strings.HasSuffix(entries[0], "001_init.sql") {
		t.Fatalf("first migration must be 001_init.sql, got %s", entries[0])
	}
	// Keep the shipped migrations embedded when new versions are appended.
	for _, required := range []string{"032_automation_scope.sql", "036_document_processing_time.sql", "037_background_upload.sql"} {
		if !slices.Contains(entries, "migrations/"+required) {
			t.Errorf("missing embedded migration %s", required)
		}
	}
	for i := 1; i < len(entries); i++ {
		if strings.SplitN(entries[i-1], "_", 2)[0] >= strings.SplitN(entries[i], "_", 2)[0] {
			t.Errorf("migration versions must increase: %s then %s", entries[i-1], entries[i])
		}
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
