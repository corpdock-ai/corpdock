package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/jackc/pgx/v5"
)

var (
	errDeleteForbidden   = errors.New("无权删除其他员工的私有数据")
	errDeleteUnavailable = errors.New("database unavailable")
	errDeleteRunning     = errors.New("会话正在运行，请先结束当前任务")
)

type deletedArtifact struct {
	Filename  string
	ObjectKey string
	Size      int64
}

func (s *Server) lockOwnedSession(ctx context.Context, tx pgx.Tx, sessionID string) error {
	var ownerID string
	if err := tx.QueryRow(ctx, "SELECT COALESCE(user_id,'') FROM sessions WHERE id=$1 FOR UPDATE", sessionID).Scan(&ownerID); err != nil {
		return err
	}
	p := PrincipalFromContext(ctx)
	if !p.IsSuperAdmin() && (p.UserID == "" || ownerID != p.UserID) {
		return errDeleteForbidden
	}
	if s.runHub != nil && s.runHub.Status(sessionID).Running {
		return errDeleteRunning
	}
	return nil
}

// Delete session metadata and dependent rows atomically. Object storage must
// only be touched after this transaction has committed.
func (s *Server) deleteSessionRecord(ctx context.Context, sessionID string) ([]string, error) {
	if s.store == nil || s.store.Pool == nil {
		return nil, errDeleteUnavailable
	}
	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err := s.lockOwnedSession(ctx, tx, sessionID); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "DELETE FROM artifacts WHERE session_id=$1 RETURNING COALESCE(object_key,'')", sessionID)
	if err != nil {
		return nil, err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE approval_requests SET status='expired', tool_output='会话已删除，审批单自动取消', resolved_at=NOW()
		WHERE session_id=$1 AND status='pending'
	`, sessionID); err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, "DELETE FROM sessions WHERE id=$1", sessionID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, pgx.ErrNoRows
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return keys, nil
}

func (s *Server) deleteArtifactRecord(ctx context.Context, artifactID string) (deletedArtifact, error) {
	if s.store == nil || s.store.Pool == nil {
		return deletedArtifact{}, errDeleteUnavailable
	}
	tx, err := s.store.Pool.Begin(ctx)
	if err != nil {
		return deletedArtifact{}, err
	}
	defer tx.Rollback(ctx)
	var sessionID string
	if err := tx.QueryRow(ctx, "SELECT session_id FROM artifacts WHERE id=$1", artifactID).Scan(&sessionID); err != nil {
		return deletedArtifact{}, err
	}
	if err := s.lockOwnedSession(ctx, tx, sessionID); err != nil {
		return deletedArtifact{}, err
	}
	var item deletedArtifact
	if err := tx.QueryRow(ctx, `
		DELETE FROM artifacts WHERE id=$1 AND session_id=$2
		RETURNING filename, COALESCE(object_key,''), COALESCE(size_bytes,0)
	`, artifactID, sessionID).Scan(&item.Filename, &item.ObjectKey, &item.Size); err != nil {
		return deletedArtifact{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return deletedArtifact{}, err
	}
	return item, nil
}

type objectCleanup struct {
	Deleted  int
	Failed   []string
	Retained int
}

func (s *Server) cleanDeletedArtifactObjects(ctx context.Context, keys []string) objectCleanup {
	var result objectCleanup
	seen := make(map[string]bool, len(keys))
	for _, key := range keys {
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		if s.registry == nil || s.registry.Storage == nil {
			result.Failed = append(result.Failed, key)
			continue
		}
		var referenced bool
		err := s.store.Pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM artifacts WHERE object_key=$1)", key).Scan(&referenced)
		if err != nil {
			result.Failed = append(result.Failed, key)
			continue
		}
		if referenced {
			result.Retained++
			continue
		}
		if err := s.registry.Storage.Delete(ctx, key); err != nil {
			result.Failed = append(result.Failed, key)
			continue
		}
		result.Deleted++
	}
	return result
}

// Only reclaim direct session objects. A historical client can have put a
// slash in its session ID, so deleting an ancestor's whole prefix is unsafe.
func (s *Server) cleanSessionObjectPrefix(ctx context.Context, namespace, sessionID string) objectCleanup {
	prefix := drivers.SessionObjectPrefix(namespace, sessionID)
	var result objectCleanup
	if s.registry == nil || s.registry.Storage == nil {
		return result
	}
	items, err := s.registry.Storage.List(ctx, prefix, 500)
	if err != nil {
		result.Failed = append(result.Failed, prefix)
		return result
	}
	for _, item := range items {
		if !drivers.IsSessionObjectKey(namespace, sessionID, item.Key) {
			continue
		}
		one := s.cleanDeletedArtifactObjects(ctx, []string{item.Key})
		result.Deleted += one.Deleted
		result.Retained += one.Retained
		result.Failed = append(result.Failed, one.Failed...)
	}
	if len(items) == 500 {
		// The object listing is bounded. Keep the prefix in the audit trail
		// when there may be additional objects to reclaim.
		result.Failed = append(result.Failed, prefix)
	}
	return result
}

func deletionCleanupContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
}

func writeDeleteError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "数据不存在"})
	case errors.Is(err, errDeleteForbidden):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
	case errors.Is(err, errDeleteRunning):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case errors.Is(err, errDeleteUnavailable):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "数据库删除失败，未清理对应文件"})
	}
}
