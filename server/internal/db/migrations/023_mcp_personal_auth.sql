-- 023: Enterprise Shared MCP vs Personal Per-User Authorized MCP
ALTER TABLE connectors
    ADD COLUMN IF NOT EXISTS auth_scope TEXT NOT NULL DEFAULT 'enterprise',
    ADD COLUMN IF NOT EXISTS owner_user_id TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS user_connector_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
    encrypted_token TEXT NOT NULL DEFAULT '',
    masked_token TEXT NOT NULL DEFAULT '',
    account_label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, connector_id)
);

CREATE INDEX IF NOT EXISTS idx_user_connector_creds_user ON user_connector_credentials (user_id, connector_id);
