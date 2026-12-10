-- Migration 012: Revocable Read-Only Session Share Snapshots (v0.1.25)

CREATE TABLE IF NOT EXISTS session_shares (
    id            TEXT PRIMARY KEY,
    token         TEXT NOT NULL UNIQUE,
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    created_by    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title         TEXT NOT NULL DEFAULT '企坞 AI 分析报告',
    agent_name    TEXT NOT NULL DEFAULT '',
    snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    include_tools BOOLEAN NOT NULL DEFAULT FALSE,
    view_count    BIGINT NOT NULL DEFAULT 0,
    expires_at    TIMESTAMPTZ,
    revoked       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_shares_session ON session_shares (session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_shares_active_token ON session_shares (token) WHERE revoked = FALSE;
