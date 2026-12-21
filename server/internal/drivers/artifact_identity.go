package drivers

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"path/filepath"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// sandboxArtifactID identifies the original session and full relative path.
// Display names may contain Unicode, whitespace, punctuation, or long prefixes.
func sandboxArtifactID(sessionID, relPath string) string {
	sum := sha256.Sum256([]byte(sessionID + "\x00" + relPath))
	return fmt.Sprintf("art-v2-%x", sum)
}

func resolveSandboxArtifactIdentity(ctx context.Context, pool *pgxpool.Pool, sessionID, relPath string) (string, string, error) {
	name := filepath.Base(relPath)
	legacyID := "art-" + sanitizeID(sessionID) + "-" + sanitizeID(name)
	var existingID string
	err := pool.QueryRow(ctx, `SELECT id FROM artifacts WHERE id=$1 AND session_id=$2 AND rel_path=$3`,
		legacyID, sessionID, relPath).Scan(&existingID)
	if err == nil {
		// Keep historical artifact links and their existing storage layout.
		if sandboxSessionKey(sessionID) == sessionID {
			return existingID, fmt.Sprintf("artifacts/%s/%s", sessionID, name), nil
		}
		return existingID, fmt.Sprintf("artifacts/%s/%s", sandboxArtifactID(sessionID, relPath), name), nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", "", err
	}
	id := sandboxArtifactID(sessionID, relPath)
	return id, fmt.Sprintf("artifacts/%s/%s", id, name), nil
}
