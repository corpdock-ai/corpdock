CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Organization & Unified Multi-IM Identity (Feishu / DingTalk / WeCom ready)
CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
    external_refs JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
    role TEXT NOT NULL DEFAULT 'member', -- super_admin | dept_admin | member
    status TEXT NOT NULL DEFAULT 'active', -- active | disabled
    monthly_budget_usd DOUBLE PRECISION NOT NULL DEFAULT 20.0,
    used_budget_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_im_bindings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL, -- feishu | dingtalk | wecom
    external_user_id TEXT NOT NULL,
    external_union_id TEXT NOT NULL DEFAULT '',
    external_tenant_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(platform, external_user_id)
);

-- 2. Enterprise BYOK Models & Encrypted Credentials
CREATE TABLE IF NOT EXISTS model_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider_type TEXT NOT NULL DEFAULT 'openai_compat', -- openai_compat | claude | gemini | ollama
    base_url TEXT NOT NULL,
    api_key_encrypted TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS credentials (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cred_type TEXT NOT NULL DEFAULT 'api_key', -- api_key | bearer | oauth2 | basic
    encrypted_payload TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Enterprise Connectors (MCP Gateway) & Skills
CREATE TABLE IF NOT EXISTS connectors (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    transport TEXT NOT NULL DEFAULT 'streamable_http', -- streamable_http | sse | stdio
    endpoint_url TEXT NOT NULL DEFAULT '',
    credential_id TEXT REFERENCES credentials(id) ON DELETE SET NULL,
    tool_allowlist JSONB NOT NULL DEFAULT '[]'::jsonb,
    require_approval_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '通用办公',
    version TEXT NOT NULL DEFAULT 'v1.0.0',
    description TEXT NOT NULL DEFAULT '',
    content_md TEXT NOT NULL DEFAULT '',
    policy_mode TEXT NOT NULL DEFAULT 'default_allow', -- default_allow | whitelist | blacklist
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Enterprise Knowledge Bases (Department-scoped RAG + Pluggable Parser/Embedding)
CREATE TABLE IF NOT EXISTS knowledge_bases (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    parser_driver TEXT NOT NULL DEFAULT 'markitdown',
    embedding_driver TEXT NOT NULL DEFAULT 'openai-compat',
    embedding_model TEXT NOT NULL DEFAULT 'BAAI/bge-m3',
    embedding_dimensions INT NOT NULL DEFAULT 1024,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kb_documents (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    raw_markdown TEXT NOT NULL DEFAULT '',
    parser_used TEXT NOT NULL DEFAULT 'markitdown',
    chunk_count INT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'indexed',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kb_chunks (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    chunk_index INT NOT NULL,
    content TEXT NOT NULL,
    tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
    embedding vector(1024),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_tsv ON kb_chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb ON kb_chunks (kb_id);

-- 5. Managed Agents (WMA: Agent -> Runtime -> Session -> EventLog -> Artifacts)
CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT 'bot',
    description TEXT NOT NULL DEFAULT '',
    welcome_message TEXT NOT NULL DEFAULT '',
    starter_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
    model_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
    system_prompt TEXT NOT NULL DEFAULT '',
    skill_ids TEXT[] NOT NULL DEFAULT '{}',
    connector_ids TEXT[] NOT NULL DEFAULT '{}',
    kb_ids TEXT[] NOT NULL DEFAULT '{}',
    channels JSONB NOT NULL DEFAULT '["web"]'::jsonb,
    sandbox_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    network_policy TEXT NOT NULL DEFAULT 'none', -- none | allowlist | public
    version TEXT NOT NULL DEFAULT 'v1.0.0',
    manifest JSONB NOT NULL DEFAULT '{}'::jsonb,
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    channel TEXT NOT NULL DEFAULT 'web', -- web | feishu | dingtalk | wecom
    external_chat_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '新会话',
    status TEXT NOT NULL DEFAULT 'active',
    token_input INT NOT NULL DEFAULT 0,
    token_output INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS runtimes (
    id TEXT PRIMARY KEY,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    driver TEXT NOT NULL DEFAULT 'docker',
    container_id TEXT NOT NULL DEFAULT '',
    workspace_path TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'running', -- running | paused | stopped | destroyed
    cpu_limit DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    memory_mb INT NOT NULL DEFAULT 512,
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INT NOT NULL,
    event_type TEXT NOT NULL, -- user | thinking | tool_call | tool_result | approval_required | artifact | message | error | done
    content TEXT NOT NULL DEFAULT '',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_session_events_sess_seq ON session_events (session_id, seq);

CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    filename TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. IM Channels, Automations, Pluggable Module Settings & Audit Logs
CREATE TABLE IF NOT EXISTS channel_configs (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL UNIQUE, -- feishu | dingtalk | wecom
    name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'websocket',
    app_id TEXT NOT NULL DEFAULT '',
    encrypted_secret TEXT NOT NULL DEFAULT '',
    default_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'disconnected',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS automation_tasks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    cron_expr TEXT NOT NULL DEFAULT '0 9 * * 1-5',
    prompt TEXT NOT NULL,
    push_channels JSONB NOT NULL DEFAULT '["web"]'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at TIMESTAMPTZ,
    last_status TEXT NOT NULL DEFAULT 'idle',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT 'system',
    channel TEXT NOT NULL DEFAULT 'web',
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL DEFAULT '',
    resource_id TEXT NOT NULL DEFAULT '',
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_addr TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
