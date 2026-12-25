package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/corpdock-ai/corpdock/server/internal/core"
	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func (s *Server) queueUpload(w http.ResponseWriter, r *http.Request, kb, name, path, mime string, raw []byte) {
	if s.registry == nil || s.registry.Storage == nil || s.registry.Parser == nil || s.registry.Knowledge == nil {
		writeJSON(w, 503, map[string]any{"upload_retryable": true, "error": "文件存储或解析服务未就绪"})
		return
	}
	id := "doc-" + uuid.NewString()
	key := "kb-docs/" + kb + "/" + id + "/" + name
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Minute)
	defer cancel()
	meta, err := s.registry.Storage.Put(ctx, key, bytes.NewReader(raw), int64(len(raw)), mime)
	if err != nil || meta.Key == "" {
		writeJSON(w, 502, map[string]any{"upload_retryable": true, "error": "原件保存失败，请重新上传"})
		return
	}
	_, err = s.store.Pool.Exec(ctx, `INSERT INTO kb_documents (id,kb_id,filename,source_path,object_key,object_size,storage_provider,parser_used,status,upload_lease_until)
 VALUES ($1,$2,$3,$4,$5,$6,$7,'background','pending',now())`, id, kb, name, path, meta.Key, len(raw), meta.Provider)
	if err != nil {
		if pgconn.SafeToRetry(err) || isConstraintFailure(err) {
			_ = s.registry.Storage.Delete(ctx, meta.Key)
		}
		log.Printf("queue upload %s: %v", id, err)
		writeJSON(w, 500, map[string]string{"error": "文档排队失败，请刷新后核对"})
		return
	}
	s.audit(ctx, r, "upload_kb_file", "kb_document", id, map[string]any{"kb_id": kb, "filename": name, "status": "pending"})
	writeJSON(w, 202, map[string]string{"id": id, "kb_id": kb, "status": "pending"})
}

func isConstraintFailure(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && strings.HasPrefix(pgErr.Code, "23")
}

func (s *Server) retryUpload(w http.ResponseWriter, r *http.Request, kb, id string) {
	tag, err := s.store.Pool.Exec(r.Context(), `UPDATE kb_documents SET status='pending',upload_lease_until=now(),parser_trace=COALESCE(parser_trace,'{}'::jsonb)-'processing_error'
 WHERE kb_id=$1 AND id=$2 AND status IN ('failed','error') AND object_key<>''`, kb, id)
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "重试失败"})
		return
	}
	if tag.RowsAffected() != 1 {
		writeJSON(w, 409, map[string]string{"error": "文档已在处理、已完成或没有原件"})
		return
	}
	s.audit(r.Context(), r, "retry_upload", "kb_document", id, map[string]any{"kb_id": kb})
	writeJSON(w, 202, map[string]string{"id": id, "status": "pending"})
}

type uploadTask struct {
	id, kb, name, key string
	size              int64
	lease             time.Time
}

func StartUploadWorkers(ctx context.Context, store *db.Store, reg *core.Registry) {
	for i := 0; i < 2; i++ {
		go func() {
			for ctx.Err() == nil {
				var task uploadTask
				err := store.Pool.QueryRow(ctx, `UPDATE kb_documents SET status='indexing',upload_lease_until=now()+interval '31 minutes'
 WHERE id=(SELECT id FROM kb_documents WHERE upload_lease_until<=now() AND status IN ('pending','indexing')
 ORDER BY upload_lease_until,created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,kb_id,filename,object_key,object_size,upload_lease_until`).Scan(&task.id, &task.kb, &task.name, &task.key, &task.size, &task.lease)
				if err == nil {
					task.run(ctx, store, reg)
					continue
				}
				if !errors.Is(err, pgx.ErrNoRows) && ctx.Err() == nil {
					log.Printf("upload worker: %v", err)
				}
				select {
				case <-ctx.Done():
					return
				case <-time.After(2 * time.Second):
				}
			}
		}()
	}
}

var (
	errUploadEmpty = errors.New("no text or images")
	errUploadParse = errors.New("unable to parse original")
)

// Return only stable codes to the UI. Parser errors can contain internal details.
func uploadProblem(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, errUploadEmpty):
		return "empty"
	case errors.Is(err, errUploadParse):
		return "parse"
	default:
		return "processing"
	}
}

func (t uploadTask) run(parent context.Context, store *db.Store, reg *core.Registry) {
	ctx, cancel := context.WithTimeout(parent, 30*time.Minute)
	defer cancel()
	var err error
	defer func() {
		if v := recover(); v != nil {
			err = fmt.Errorf("worker panic: %v", v)
		}
		if err == nil {
			return
		}
		log.Printf("background upload %s: %v", t.id, err)
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		status := "failed"
		if parent.Err() != nil {
			status = "pending"
		}
		_, e := store.Pool.Exec(cleanup, `UPDATE kb_documents SET status=$3,upload_lease_until=now(),
 parser_trace=CASE WHEN $3='failed' THEN COALESCE(parser_trace,'{}'::jsonb) || jsonb_build_object('processing_error',$4::text) ELSE parser_trace END
 WHERE id=$1 AND upload_lease_until=$2 AND status='indexing'`, t.id, t.lease, status, uploadProblem(err))
		if e != nil {
			log.Printf("upload status %s: %v", t.id, e)
		}
	}()
	err = t.process(ctx, store, reg)
}

func (t uploadTask) process(ctx context.Context, store *db.Store, reg *core.Registry) error {
	pg, ok := reg.Knowledge.(*drivers.PGKnowledgeEngine)
	if !ok {
		return errors.New("knowledge engine unavailable")
	}
	if t.size <= 0 || t.size > 64<<20 || !strings.HasPrefix(t.key, "kb-docs/") {
		return errors.New("invalid upload original")
	}
	rc, _, err := reg.Storage.Get(ctx, t.key)
	if err != nil {
		return err
	}
	defer rc.Close()
	raw, err := io.ReadAll(io.LimitReader(rc, t.size+1))
	if err != nil {
		return err
	}
	if int64(len(raw)) != t.size {
		return errors.New("incomplete original")
	}
	var md string
	var images []core.ParsedImageAsset
	parser := reg.Parser.Name()
	trace := drivers.ParseTrace{RequestedEngine: parser, ActualEngine: parser}
	if dr, ok := reg.Parser.(*drivers.WeKnoraDocReaderParser); ok {
		cfg := pg.LoadKBConfig(ctx, t.kb)
		image, audio := cfg.ImageProcessing, cfg.AudioProcessing
		result, e := dr.ParseRich(ctx, t.name, bytes.NewReader(raw), drivers.DocParseOptions{
			Rules: cfg.ParserEngineRules, EnableVLM: image.Enabled, VLMPipeline: image.Pipeline, VLMModelID: image.VLMModelID, VLMPrompt: image.CustomPrompt, MaxImages: image.MaxImagesPerDoc,
			EnableASR: audio.Enabled, ASRModelID: audio.ASRModelID, ASRLanguage: audio.Language, ASRPrompt: audio.Prompt,
		})
		if e != nil {
			return fmt.Errorf("%w: %w", errUploadParse, e)
		}
		md, images, parser, trace = result.Markdown, result.Images, result.EngineUsed, result.Trace
	} else {
		md, err = reg.Parser.ParseToMarkdown(ctx, t.name, bytes.NewReader(raw))
		if err != nil {
			return fmt.Errorf("%w: %w", errUploadParse, err)
		}
	}
	if strings.TrimSpace(md) == "" && len(images) == 0 {
		return errUploadEmpty
	}
	data, err := json.Marshal(trace)
	if err != nil {
		return err
	}
	tag, err := store.Pool.Exec(ctx, `UPDATE kb_documents SET raw_markdown=$4,parser_used=$5,parser_trace=$6::jsonb
 WHERE id=$1 AND kb_id=$2 AND upload_lease_until=$3 AND status='indexing'`, t.id, t.kb, t.lease, md, parser, string(data))
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("upload no longer active")
	}
	_, err = pg.IndexDocumentV2(ctx, t.kb, t.id, t.name, md, images)
	return err
}
