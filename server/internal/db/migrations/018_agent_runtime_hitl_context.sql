-- 018_agent_runtime_hitl_context.sql
-- Adds configurable Agent runtime controls (HITL confirmation policy, loop guard, timeouts, context compaction policy),
-- Skill-level human confirmation gates, and Session-level trusted tool allowlists & compaction checkpoints.

ALTER TABLE agents
    ADD COLUMN IF NOT EXISTS approval_policy TEXT NOT NULL DEFAULT 'auto_safe',
    ADD COLUMN IF NOT EXISTS require_approval_tools TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS compaction_threshold_pct INT NOT NULL DEFAULT 75,
    ADD COLUMN IF NOT EXISTS keep_recent_turns INT NOT NULL DEFAULT 4,
    ADD COLUMN IF NOT EXISTS tool_output_max_chars INT NOT NULL DEFAULT 6000,
    ADD COLUMN IF NOT EXISTS tool_timeout_sec INT NOT NULL DEFAULT 60,
    ADD COLUMN IF NOT EXISTS enable_loop_guard BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE skills
    ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS approval_prompt TEXT NOT NULL DEFAULT '';

ALTER TABLE sessions
    ADD COLUMN IF NOT EXISTS trusted_tools TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS compacted_until_seq INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS context_summary TEXT NOT NULL DEFAULT '';

ALTER TABLE approval_requests
    ADD COLUMN IF NOT EXISTS approval_kind TEXT NOT NULL DEFAULT 'mcp',
    ADD COLUMN IF NOT EXISTS skill_slug TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS reason TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS trust_session BOOLEAN NOT NULL DEFAULT FALSE;
