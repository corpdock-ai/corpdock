-- 020_session_pinned_rules.sql
-- Session-scoped pinned working instructions (/pin) that survive context compaction & auto-pruning intact.

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pinned_instructions TEXT NOT NULL DEFAULT '';
