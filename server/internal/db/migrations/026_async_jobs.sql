-- 026_async_jobs.sql: Persistent background jobs for Knowledge Graph extraction, Wiki generation, and KB reindexing.
-- Allows long-running LLM workflows to survive browser refreshes (F5) with live progress polling & deduplication.

CREATE TABLE IF NOT EXISTS async_jobs (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    progress_pct INTEGER NOT NULL DEFAULT 0,
    stage TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_async_jobs_resource
    ON async_jobs (job_type, resource_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_async_jobs_status
    ON async_jobs (status, updated_at DESC);
