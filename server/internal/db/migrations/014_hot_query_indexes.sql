-- CorpDock v0.1.32 Hot Query Index Optimization (verified via PG17 catalog & EXPLAIN ANALYZE)
-- All statements are idempotent (IF NOT EXISTS) and safe for online re-runs.

CREATE INDEX IF NOT EXISTS idx_traces_created ON traces (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traces_status_created ON traces (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtimes_status_active ON runtimes (status, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtimes_session ON runtimes (session_id);
CREATE INDEX IF NOT EXISTS idx_users_dept_status ON users (department_id, status);
CREATE INDEX IF NOT EXISTS idx_kb_documents_tags_gin ON kb_documents USING gin (tags);
