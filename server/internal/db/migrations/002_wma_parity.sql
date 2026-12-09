-- 002_wma_parity.sql: WorkBuddy Managed Agents (WMA) full parity schema
-- Adds: agent_versions (with Manifest v2.0 & traffic routing), traces (with Span waterfall),
-- agent access_config & publish_scope, credential rotation metadata, channel version_policy.

ALTER TABLE agents
    ADD COLUMN IF NOT EXISTS avatar_color TEXT NOT NULL DEFAULT '#2563EB',
    ADD COLUMN IF NOT EXISTS publish_scope TEXT NOT NULL DEFAULT 'all', -- none | all | specific_depts
    ADD COLUMN IF NOT EXISTS access_config JSONB NOT NULL DEFAULT '{"public_api_enabled":true,"private_vpc_enabled":false,"private_endpoint":"","a2a_enabled":true}'::jsonb;

ALTER TABLE credentials
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active', -- active | expired | disabled
    ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE channel_configs
    ADD COLUMN IF NOT EXISTS version_policy TEXT NOT NULL DEFAULT 'follow_latest', -- follow_latest | pinned
    ADD COLUMN IF NOT EXISTS pinned_version TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS agent_versions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    version_tag TEXT NOT NULL,
    traffic_weight INT NOT NULL DEFAULT 0, -- 0..100
    description TEXT NOT NULL DEFAULT '',
    model_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
    system_prompt TEXT NOT NULL DEFAULT '',
    welcome_message TEXT NOT NULL DEFAULT '',
    starter_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
    skill_ids TEXT[] NOT NULL DEFAULT '{}',
    connector_ids TEXT[] NOT NULL DEFAULT '{}',
    kb_ids TEXT[] NOT NULL DEFAULT '{}',
    manifest JSONB NOT NULL DEFAULT '{}'::jsonb,
    published_by TEXT NOT NULL DEFAULT 'Leo (企业超管)',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(agent_id, version_tag)
);
CREATE INDEX IF NOT EXISTS idx_agent_versions_agent ON agent_versions (agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS traces (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    user_id TEXT NOT NULL DEFAULT 'user-admin',
    channel TEXT NOT NULL DEFAULT 'web',
    input_text TEXT NOT NULL DEFAULT '',
    output_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'success', -- success | error
    duration_ms INT NOT NULL DEFAULT 0,
    first_token_ms INT NOT NULL DEFAULT 0,
    tokens_used INT NOT NULL DEFAULT 0,
    cost_credits DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    spans JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_traces_agent_created ON traces (agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traces_session ON traces (session_id, created_at DESC);
