-- Migration 011: Tri-IM Outbound Group Robot Webhooks (v0.1.18) & Enterprise Scoped OpenAI API Keys (v0.1.19)

ALTER TABLE channel_configs
    ADD COLUMN IF NOT EXISTS outbound_webhook_enc TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS outbound_sign_enc    TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS api_keys (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    key_prefix      TEXT NOT NULL,
    key_hash        TEXT NOT NULL UNIQUE,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_id        TEXT NOT NULL DEFAULT '',
    scopes          JSONB NOT NULL DEFAULT '["chat","models"]'::jsonb,
    rate_limit_rpm  INT NOT NULL DEFAULT 60,
    usage_count     BIGINT NOT NULL DEFAULT 0,
    last_used_at    TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ,
    revoked         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_active_hash ON api_keys (key_hash) WHERE revoked = FALSE;
