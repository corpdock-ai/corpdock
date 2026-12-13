-- 021_runtime_hot_indexes.sql
-- Covering & partial composite indexes for v0.1.205 Agent Runtime, HITL, Context Compaction & KV-Cache hot queries.

CREATE INDEX IF NOT EXISTS idx_billing_ledger_session_tx
    ON billing_ledger (session_id, tx_type)
    WHERE session_id IS NOT NULL AND session_id <> '';

CREATE INDEX IF NOT EXISTS idx_approvals_session_pending
    ON approval_requests (session_id, status)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_approvals_agent_created
    ON approval_requests (agent_id, created_at DESC)
    WHERE agent_id IS NOT NULL AND agent_id <> '';

CREATE INDEX IF NOT EXISTS idx_session_events_sess_compaction
    ON session_events (session_id, seq DESC)
    WHERE event_type = 'compaction';

CREATE INDEX IF NOT EXISTS idx_skills_enabled_hitl
    ON skills (slug)
    WHERE enabled = TRUE AND require_approval = TRUE;
