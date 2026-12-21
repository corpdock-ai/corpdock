package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func deletionFixturePool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CORPDOCK_TEST_DATABASE_URL to an isolated migrated test database")
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func deletionRequest(method, url, id, body string, principal RequestPrincipal) *http.Request {
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	if id != "" {
		req.SetPathValue("id", id)
	}
	return req.WithContext(context.WithValue(req.Context(), principalCtxKey{}, principal))
}

func storeDeletionFixture(t *testing.T, pool *pgxpool.Pool, objectStore core.ObjectStore, tag, key string) (string, string) {
	t.Helper()
	ctx := context.Background()
	sid, aid := "qa-delete-"+tag, "art-qa-delete-"+tag
	if _, err := pool.Exec(ctx, "INSERT INTO sessions(id,user_id) VALUES($1,'user-admin')", sid); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DELETE FROM sessions WHERE id=$1", sid); err != nil {
			t.Error(err)
		}
	})
	if _, err := objectStore.Put(ctx, key, bytes.NewBufferString("fixture"), 7, "application/octet-stream"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO artifacts(id,session_id,filename,rel_path,object_key,size_bytes)
		VALUES($1,$2,'fixture.bin','outputs/fixture.bin',$3,7)
	`, aid, sid, key); err != nil {
		t.Fatal(err)
	}
	return sid, aid
}

func assertStoredFixture(t *testing.T, objectStore core.ObjectStore, key string) {
	t.Helper()
	rc, _, err := objectStore.Get(context.Background(), key)
	if err != nil {
		t.Fatalf("object was removed: %v", err)
	}
	defer rc.Close()
	raw, err := io.ReadAll(rc)
	if err != nil || string(raw) != "fixture" {
		t.Fatalf("unexpected object bytes %q (%v)", raw, err)
	}
}

func TestDeleteTransactionPreservesObjectsOnDatabaseFailure(t *testing.T) {
	pool := deletionFixturePool(t)
	for _, table := range []string{"artifacts", "sessions"} {
		t.Run(table, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			tag := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
			store := drivers.NewLocalObjectStore(t.TempDir())
			key := "artifacts/" + tag + "/fixture.bin"
			sid, aid := storeDeletionFixture(t, pool, store, tag, key)
			approvalID := "qa-approval-" + tag
			if _, err := pool.Exec(ctx, "INSERT INTO approval_requests(id,session_id,tool_name) VALUES($1,$2,'fixture')", approvalID, sid); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if _, err := pool.Exec(context.Background(), "DELETE FROM approval_requests WHERE id=$1", approvalID); err != nil {
					t.Error(err)
				}
			})
			target := aid
			if table == "sessions" {
				target = sid
			}
			trigger := "qa_delete_" + tag
			sql := fmt.Sprintf(`
				CREATE FUNCTION %[1]s() RETURNS trigger LANGUAGE plpgsql AS $$
					BEGIN RAISE EXCEPTION 'synthetic deletion failure'; END;
				$$;
				CREATE TRIGGER %[1]s BEFORE DELETE ON %[2]s FOR EACH ROW
				WHEN (OLD.id='%[3]s') EXECUTE FUNCTION %[1]s()
			`, trigger, table, target)
			if _, err := pool.Exec(ctx, sql); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if _, err := pool.Exec(context.Background(), fmt.Sprintf("DROP TRIGGER %s ON %s; DROP FUNCTION %s()", trigger, table, trigger)); err != nil {
					t.Error(err)
				}
			})
			srv := &Server{store: &db.Store{Pool: pool}, registry: &core.Registry{Storage: store}}
			principal := RequestPrincipal{UserID: "user-admin", Role: "super_admin"}
			req := deletionRequest(http.MethodDelete, "/api/v1/"+table+"/"+target, target, "", principal)
			rec := httptest.NewRecorder()
			if table == "artifacts" {
				srv.handleDeleteArtifact(rec, req)
			} else {
				srv.handleDeleteSession(rec, req)
			}
			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("failed database deletion reported %d: %s", rec.Code, rec.Body.String())
			}
			var artifactExists, sessionExists bool
			if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM artifacts WHERE id=$1), EXISTS(SELECT 1 FROM sessions WHERE id=$2)", aid, sid).Scan(&artifactExists, &sessionExists); err != nil {
				t.Fatal(err)
			}
			if !artifactExists || !sessionExists {
				t.Fatal("database failure left partial metadata deletion")
			}
			var status string
			if err := pool.QueryRow(ctx, "SELECT status FROM approval_requests WHERE id=$1", approvalID).Scan(&status); err != nil || status != "pending" {
				t.Fatalf("failed deletion changed approval status: %q (%v)", status, err)
			}
			assertStoredFixture(t, store, key)
		})
	}
}

func TestDeleteArtifactRetainsSharedObjectAndCountsActualBatchDeletion(t *testing.T) {
	pool := deletionFixturePool(t)
	tag := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	key := "artifacts/" + tag + "/fixture.bin"
	store := drivers.NewLocalObjectStore(t.TempDir())
	sidA, aidA := storeDeletionFixture(t, pool, store, tag+"a", key)
	_, aidB := storeDeletionFixture(t, pool, store, tag+"b", key)
	srv := &Server{store: &db.Store{Pool: pool}, registry: &core.Registry{Storage: store}}
	admin := RequestPrincipal{UserID: "user-admin", Role: "super_admin"}
	member := RequestPrincipal{UserID: "user-fin1", Role: "member"}
	rec := httptest.NewRecorder()
	srv.handleDeleteArtifact(rec, deletionRequest(http.MethodDelete, "/api/v1/artifacts/"+aidA, aidA, "", member))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("other user delete status %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	srv.handleDeleteArtifact(rec, deletionRequest(http.MethodDelete, "/api/v1/artifacts/"+aidA, aidA, "", admin))
	if rec.Code != http.StatusOK {
		t.Fatalf("first delete: %s", rec.Body.String())
	}
	assertStoredFixture(t, store, key)
	var exists bool
	if err := pool.QueryRow(context.Background(), "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1)", sidA).Scan(&exists); err != nil || !exists {
		t.Fatal("single artifact delete removed the whole session")
	}
	body, _ := json.Marshal(map[string]any{"artifact_ids": []string{aidB, aidB, aidA}})
	rec = httptest.NewRecorder()
	srv.handleBatchDeleteArtifacts(rec, deletionRequest(http.MethodPost, "/api/v1/artifacts/batch-delete", "", string(body), admin))
	var result struct {
		Deleted int   `json:"deleted_count"`
		Freed   int64 `json:"freed_bytes"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != 200 || result.Deleted != 1 || result.Freed != 7 {
		t.Fatalf("batch deletion result: %d %s (%v)", rec.Code, rec.Body.String(), err)
	}
	if rc, _, err := store.Get(context.Background(), key); err == nil {
		rc.Close()
		t.Fatal("last reference was removed but object was not reclaimed")
	}
}

type failingArtifactObjectStore struct{ core.ObjectStore }

func (failingArtifactObjectStore) Delete(context.Context, string) error {
	return errors.New("synthetic object storage failure")
}

func TestDeleteArtifactReportsPostCommitObjectFailure(t *testing.T) {
	pool := deletionFixturePool(t)
	tag := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	key := "artifacts/" + tag + "/fixture.bin"
	store := drivers.NewLocalObjectStore(t.TempDir())
	_, aid := storeDeletionFixture(t, pool, store, tag, key)
	srv := &Server{store: &db.Store{Pool: pool}, registry: &core.Registry{Storage: failingArtifactObjectStore{store}}}
	admin := RequestPrincipal{UserID: "user-admin", Role: "super_admin"}
	rec := httptest.NewRecorder()
	srv.handleDeleteArtifact(rec, deletionRequest(http.MethodDelete, "/api/v1/artifacts/"+aid, aid, "", admin))
	var result struct {
		ObjectGC bool `json:"object_gc"`
		Failed   int  `json:"object_gc_failed"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != 200 || result.ObjectGC || result.Failed != 1 {
		t.Fatalf("storage failure not reported: %d %s (%v)", rec.Code, rec.Body.String(), err)
	}
	assertStoredFixture(t, store, key)
	var exists bool
	if err := pool.QueryRow(context.Background(), "SELECT EXISTS(SELECT 1 FROM artifacts WHERE id=$1)", aid).Scan(&exists); err != nil || exists {
		t.Fatalf("metadata delete not committed: %t (%v)", exists, err)
	}
}
