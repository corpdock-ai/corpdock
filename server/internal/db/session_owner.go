package db

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

var ErrSessionAccessDenied = errors.New("会话标识已被占用或无权访问")

type SessionClaim struct {
	ID      string
	AgentID *string
	UserID  *string
	Channel string
	Title   string
	Draft   bool
}

// ClaimSession establishes ownership before any conversation or sandbox work.
// The new-workspace check runs while an inserted row is still uncommitted.
func (s *Store) ClaimSession(ctx context.Context, claim SessionClaim, checkNew func() error) error {
	if s == nil || s.Pool == nil {
		return errors.New("database unavailable")
	}
	if strings.TrimSpace(claim.ID) == "" || claim.Channel == "" {
		return ErrSessionAccessDenied
	}
	if claim.UserID == nil && !strings.HasPrefix(claim.Channel, "embed:") {
		return ErrSessionAccessDenied
	}
	if claim.UserID != nil && strings.TrimSpace(*claim.UserID) == "" {
		return ErrSessionAccessDenied
	}
	status := "active"
	if claim.Draft {
		status = "draft"
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var inserted string
	err = tx.QueryRow(ctx, `
		INSERT INTO sessions (id, agent_id, user_id, channel, title, status)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (id) DO NOTHING
		RETURNING id
	`, claim.ID, claim.AgentID, claim.UserID, claim.Channel, claim.Title, status).Scan(&inserted)
	switch {
	case err == nil:
		if checkNew != nil {
			if err := checkNew(); err != nil {
				return err
			}
		}
	case errors.Is(err, pgx.ErrNoRows):
		tag, err := tx.Exec(ctx, `
			UPDATE sessions
			SET agent_id=CASE WHEN sessions.status='draft' AND $6='active' THEN $2 ELSE agent_id END,
			    title=CASE WHEN sessions.status='draft' AND $6='active' THEN $5 ELSE title END,
			    status=CASE WHEN sessions.status='draft' AND $6='active' THEN $6 ELSE status END,
			    updated_at=NOW()
			WHERE id=$1 AND (
				(user_id IS NOT DISTINCT FROM $3 AND ($3::text IS NOT NULL OR channel=$4))
				OR EXISTS(SELECT 1 FROM users WHERE id=$3 AND role='super_admin' AND status='active')
			)
		`, claim.ID, claim.AgentID, claim.UserID, claim.Channel, claim.Title, status)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrSessionAccessDenied
		}
	default:
		return err
	}
	return tx.Commit(ctx)
}
