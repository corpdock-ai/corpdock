-- 028_perf_indexes_cleanup.sql
-- Drop redundant duplicate index on sessions (identical to idx_sessions_user_pinned_updated)
-- and add partial active-chunk index for faster filtered KB lookups.

DROP INDEX IF EXISTS idx_sessions_user_pin_upd;

CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb_enabled
    ON kb_chunks (kb_id)
    WHERE enabled = TRUE;
