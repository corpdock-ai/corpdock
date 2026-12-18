-- Preserve the state of a chunk before each successful manual edit or rollback.
CREATE TABLE IF NOT EXISTS kb_chunk_revisions (
    id TEXT PRIMARY KEY,
    chunk_id TEXT NOT NULL REFERENCES kb_chunks(id) ON DELETE CASCADE,
    version_num INT NOT NULL,
    content TEXT NOT NULL,
    enabled BOOLEAN NOT NULL,
    edited_by TEXT NOT NULL DEFAULT '',
    edited_by_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_chunk_revisions_version ON kb_chunk_revisions (chunk_id, version_num DESC);
