package gov

import (
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
)

func TestAutomationLegacyTargetsMigration(t *testing.T) {
	ctx := t.Context()
	store := automationStore(t)
	vault := crypto.NewVault("isolated-test-key")
	_, err := store.Pool.Exec(ctx, `INSERT INTO automation_tasks(id,webhook_targets)
 SELECT 'old-'||i,'[{"secret":"old-key","url":"https://example.org/notify"}]'::jsonb FROM generate_series(1,101) AS i`)
	if err != nil {
		t.Fatal(err)
	}
	var first string
	for i := 0; i < 2; i++ {
		if err := EncryptLegacyAutomationTargets(ctx, store, vault); err != nil {
			t.Fatal(err)
		}
		var raw string
		var sealed, empty int
		err = store.Pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE webhook_targets ? 'encrypted'),
   count(*) FILTER (WHERE webhook_targets='[]'::jsonb),
   (SELECT webhook_targets::text FROM automation_tasks WHERE id='old-1') FROM automation_tasks`).Scan(&sealed, &empty, &raw)
		if err != nil || sealed != 101 || empty != 1 || strings.Contains(raw, "old-key") || (i > 0 && first != raw) {
			t.Fatalf("migration failed: sealed=%d empty=%d err=%v", sealed, empty, err)
		}
		targets, err := DecodeAutomationTargets(vault, []byte(raw))
		if err != nil || len(targets) != 1 || targets[0].Secret != "old-key" {
			t.Fatal("could not recover original secret")
		}
		first = raw
	}
}
