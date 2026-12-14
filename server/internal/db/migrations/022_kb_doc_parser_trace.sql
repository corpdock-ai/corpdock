-- 022: Persist structured document parser channel trace (requested engine, actual engine, fallback reason, batch_id)
ALTER TABLE kb_documents
    ADD COLUMN IF NOT EXISTS parser_trace JSONB NOT NULL DEFAULT '{}'::jsonb;
