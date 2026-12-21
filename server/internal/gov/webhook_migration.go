package gov

import (
	"context"

	"github.com/corpdock-ai/corpdock/server/internal/crypto"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/jackc/pgx/v5"
)

// EncryptLegacyAutomationTargets preserves the entire original JSON, including
// fields unknown to this version. Lock each batch against concurrent edits.
func EncryptLegacyAutomationTargets(ctx context.Context, store *db.Store, vault *crypto.Vault) error {
	type target struct {
		ID  string
		Raw []byte
	}
	for {
		var count int
		err := pgx.BeginFunc(ctx, store.Pool, func(tx pgx.Tx) error {
			rows, err := tx.Query(ctx, `SELECT id, webhook_targets FROM automation_tasks
    WHERE jsonb_typeof(webhook_targets)='array' AND webhook_targets <> '[]'::jsonb
    ORDER BY id LIMIT 100 FOR UPDATE`)
			if err != nil {
				return err
			}
			tasks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[target])
			if err != nil {
				return err
			}
			count = len(tasks)
			for _, task := range tasks {
				sealed, err := sealAutomationTargets(vault, task.Raw)
				if err != nil {
					return err
				}
				if _, err = tx.Exec(ctx, `UPDATE automation_tasks SET webhook_targets=$1::jsonb WHERE id=$2`, sealed, task.ID); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil || count == 0 {
			return err
		}
	}
}
