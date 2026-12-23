package drivers

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/jackc/pgx/v5/pgxpool"
)

type repairProvider struct {
	stubEmbedder
	inputs      []string
	beforeWrite func()
}

func (e *repairProvider) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	e.inputs = append(e.inputs, texts...)
	if e.beforeWrite != nil {
		e.beforeWrite()
		e.beforeWrite = nil
	}
	return e.stubEmbedder.Embed(ctx, texts)
}

func TestRepairMissingVectors(t *testing.T) {
	dsn := os.Getenv("CORPDOCK_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CORPDOCK_TEST_DATABASE_URL to run PostgreSQL tests")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 1
	cfg.ConnConfig.RuntimeParams["search_path"] = "pg_temp,public"
	ctx := t.Context()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, `
 CREATE TEMP TABLE knowledge_bases(id text primary key,embedding_model_id text, embedding_model text,embedding_dimensions int,updated_at timestamptz);
 CREATE TEMP TABLE kb_chunks(id text primary key,kb_id text,content text,context_header text,enabled bool,chunk_type text,embedding vector(1024));
 INSERT INTO knowledge_bases(id,embedding_model) VALUES('kb','demo'), ('another','demo');
 INSERT INTO kb_chunks VALUES ('hidden','kb','draft','',false,'text',null),
 ('container','kb','context','',true,'parent',null),
 ('photo','kb','开启视觉 VLM 模型后可自动解析','',true,'image',null),
 ('other','another','team','',true,'text',null),
 ('a','kb','first','Section',true,'text',null),('b','kb','second','',true,'text',null),
 ('original','kb','exists','',true,'text',array_fill(1::real,ARRAY[1024])::vector);`)
	if err != nil {
		t.Fatal(err)
	}
	emb := new(repairProvider)
	p := NewPGKnowledgeEngine(&db.Store{Pool: pool}, emb)
	if n, err := p.FillMissingVectors(ctx, ""); err == nil || n != 0 {
		t.Fatal("global repair must require a KB")
	}
	emb.beforeWrite = func() {
		_, err := pool.Exec(ctx, "UPDATE kb_chunks SET content='edited' WHERE id='b'")
		if err != nil {
			t.Fatal(err)
		}
	}
	if n, err := p.FillMissingVectors(ctx, "kb"); err == nil || n != 0 || !strings.Contains(err.Error(), "切片已经更新") {
		t.Fatalf("stale write should roll back %d %v", n, err)
	}
	emb.inputs = nil
	if n, err := p.FillMissingVectors(ctx, "kb"); err != nil || n != 2 {
		t.Fatalf("repair %d %v", n, err)
	}
	if strings.Join(emb.inputs, "|") != "Section\nfirst|edited" {
		t.Fatalf("unexpected inputs %q", emb.inputs)
	}
	if n, err := p.FillMissingVectors(ctx, "kb"); err != nil || n != 0 || len(emb.inputs) != 2 {
		t.Fatalf("repeated repair %d %v", n, err)
	}
	emb.failIdx = map[string]bool{"edited": true}
	if n, err := p.ReindexKB(ctx, "kb"); err == nil || n != 0 {
		t.Fatalf("partial reindex %d %v", n, err)
	}
	var count int
	var original float64
	if err := pool.QueryRow(ctx, `SELECT COUNT(embedding), max((embedding::real[])[1]) FILTER(WHERE id='original') FROM kb_chunks`).Scan(&count, &original); err != nil || count != 3 || original != 1 {
		t.Fatalf("original changed %d %f %v", count, original, err)
	}
	if _, err := pool.Exec(ctx, "UPDATE knowledge_bases SET embedding_model_id='disabled' WHERE id='kb'"); err != nil {
		t.Fatal(err)
	}
	calls := emb.calls.Load()
	if n, err := p.ReindexKB(ctx, "kb"); err == nil || n != 0 || calls != emb.calls.Load() {
		t.Fatalf("missing explicit binding leaked to another provider %d %v", n, err)
	}
}
