package db

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestClaimSessionOwnershipAndDraftPromotion(t *testing.T) {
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
	store := &Store{Pool: pool}
	id := "qa-owner-" + uuid.NewString()[:8]
	defer func() {
		if _, err := pool.Exec(context.Background(), "DELETE FROM sessions WHERE id = ANY($1)", []string{id, id + "-guest", id + "-orphan"}); err != nil {
			t.Error(err)
		}
	}()

	users := []string{"user-sales1", "user-fin1"}
	results := make([]error, len(users))
	var wg sync.WaitGroup
	for i := range users {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i] = store.ClaimSession(ctx, SessionClaim{
				ID: id, UserID: &users[i], Channel: "web", Title: "draft", Draft: true,
			}, nil)
		}(i)
	}
	wg.Wait()
	var owner string
	for i, err := range results {
		if err == nil {
			if owner != "" {
				t.Fatal("both concurrent claimants obtained ownership")
			}
			owner = users[i]
		} else if !errors.Is(err, ErrSessionAccessDenied) {
			t.Fatal(err)
		}
	}
	if owner == "" {
		t.Fatal("neither claimant obtained ownership")
	}
	admin := "user-admin"
	if err := store.ClaimSession(ctx, SessionClaim{ID: id, UserID: &admin, Channel: "web", Title: "new chat"}, nil); err != nil {
		t.Fatalf("administrator could not access the existing draft: %v", err)
	}
	var gotOwner, title, status string
	if err := pool.QueryRow(ctx, "SELECT user_id,title,status FROM sessions WHERE id=$1", id).Scan(&gotOwner, &title, &status); err != nil {
		t.Fatal(err)
	}
	if gotOwner != owner || title != "new chat" || status != "active" {
		t.Fatalf("ownership or draft promotion failed: owner=%s title=%s status=%s", gotOwner, title, status)
	}
	if err := store.ClaimSession(ctx, SessionClaim{ID: id, UserID: &owner, Channel: "web", Title: "another title"}, func() error { return ErrSessionAccessDenied }); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT title FROM sessions WHERE id=$1", id).Scan(&title); err != nil || title != "new chat" {
		t.Fatalf("existing title overwritten: %q (%v)", title, err)
	}
	guest := SessionClaim{ID: id + "-guest", Channel: "embed:one", Title: "guest"}
	if err := store.ClaimSession(ctx, guest, nil); err != nil {
		t.Fatal(err)
	}
	guest.Channel = "embed:two"
	if err := store.ClaimSession(ctx, guest, nil); !errors.Is(err, ErrSessionAccessDenied) {
		t.Fatalf("different guest channel gained access: %v", err)
	}

	orphan := SessionClaim{ID: id + "-orphan", UserID: &owner, Channel: "web", Title: "orphan"}
	if err := store.ClaimSession(ctx, orphan, func() error { return ErrSessionAccessDenied }); !errors.Is(err, ErrSessionAccessDenied) {
		t.Fatalf("unowned workspace was claimed: %v", err)
	}
	var exists bool
	if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1)", orphan.ID).Scan(&exists); err != nil || exists {
		t.Fatalf("rejected claim left a session row: exists=%t (%v)", exists, err)
	}
}
