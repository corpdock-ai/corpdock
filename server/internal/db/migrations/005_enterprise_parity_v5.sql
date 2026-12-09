-- CorpDock v0.5 -> v1.0 Enterprise Parity Migration (WorkBuddy Enterprise + WeKnora v0.9)
-- Pure PostgreSQL 17 (pgvector + pg_trgm), zero extra infra containers!

-- ==================== 1. FOUR-CATEGORY MODEL HUB (Chat / Embedding / Rerank / VLM) ====================
ALTER TABLE model_providers
    ADD COLUMN IF NOT EXISTS model_type TEXT NOT NULL DEFAULT 'chat',
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'custom',
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS dimensions INT NOT NULL DEFAULT 1024,
    ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '{"supports_vision":false,"supports_thinking":false,"max_context_tokens":128000,"max_output_tokens":8192}'::jsonb,
    ADD COLUMN IF NOT EXISTS visible_channels TEXT[] NOT NULL DEFAULT ARRAY['web','feishu','dingtalk','wecom'],
    ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 100;

-- ==================== 2. UNIFIED WORKBUDDY RESOURCE POLICY ENGINE ====================
-- Powers Skills, Models, Connectors & Agents with exact WorkBuddy precedence:
-- Visible + Enabled -> Intersect all matching 'restrict' -> Subtract all matching 'block'
CREATE TABLE IF NOT EXISTS resource_policies (
    id TEXT PRIMARY KEY,
    resource_type TEXT NOT NULL, -- skill | model | connector | agent
    name TEXT NOT NULL,
    policy_type TEXT NOT NULL,   -- restrict | block
    target_resource_ids TEXT[] NOT NULL DEFAULT '{}',
    scope_dept_ids TEXT[] NOT NULL DEFAULT '{}',
    scope_user_ids TEXT[] NOT NULL DEFAULT '{}',
    description TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_resource_policies_type ON resource_policies (resource_type);

-- ==================== 3. ENTERPRISE SKILLS 2.0 (Multi-File Bundle + Static Scanner + Categories + Stats) ====================
ALTER TABLE skills
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'custom',
    ADD COLUMN IF NOT EXISTS category_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS author TEXT NOT NULL DEFAULT 'enterprise-admin',
    ADD COLUMN IF NOT EXISTS manifest_yaml TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scan_status TEXT NOT NULL DEFAULT 'passed',
    ADD COLUMN IF NOT EXISTS scan_risk_level TEXT NOT NULL DEFAULT 'low',
    ADD COLUMN IF NOT EXISTS scan_report JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS scan_override_by TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scan_override_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS scanned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS allowed_user_ids TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS featured_order INT NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS env_vars_encrypted JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS package_sha256 TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published';

CREATE TABLE IF NOT EXISTS skill_files (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    path TEXT NOT NULL, -- SKILL.md | manifest.yaml | scripts/... | references/... | assets/...
    content TEXT NOT NULL DEFAULT '',
    is_binary BOOLEAN NOT NULL DEFAULT FALSE,
    size_bytes INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(skill_id, path)
);
CREATE INDEX IF NOT EXISTS idx_skill_files_skill ON skill_files (skill_id);

CREATE TABLE IF NOT EXISTS skill_categories (
    id TEXT PRIMARY KEY,
    level INT NOT NULL DEFAULT 2, -- 1 (fixed tabs) | 2 (sub-categories)
    parent_source TEXT NOT NULL DEFAULT 'custom', -- builtin | custom | skillhub | suite
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 100,
    visible BOOLEAN NOT NULL DEFAULT TRUE,
    allowed_dept_ids TEXT[] NOT NULL DEFAULT ARRAY['dept-root'],
    allowed_user_ids TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS skill_usage_logs (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL DEFAULT 'user-admin',
    dept_id TEXT NOT NULL DEFAULT 'dept-root',
    agent_id TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT 'invoke', -- install | invoke
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_skill_usage_skill_ts ON skill_usage_logs (skill_id, created_at DESC);

-- ==================== 4. CONNECTORS 2.0 & CREDENTIALS 2.0 ====================
ALTER TABLE connectors
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'custom',
    ADD COLUMN IF NOT EXISTS auth_type TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS auth_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS homepage_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS custom_headers JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS timeout_sec INT NOT NULL DEFAULT 30,
    ADD COLUMN IF NOT EXISTS allowed_dept_ids TEXT[] NOT NULL DEFAULT ARRAY['dept-root'],
    ADD COLUMN IF NOT EXISTS allowed_user_ids TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE credentials
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS connector_usage_logs (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
    tool_name TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL DEFAULT 'user-admin',
    dept_id TEXT NOT NULL DEFAULT 'dept-root',
    status TEXT NOT NULL DEFAULT 'ok',
    duration_ms INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connector_usage_ts ON connector_usage_logs (connector_id, created_at DESC);

-- ==================== 5. AUTOMATIONS 2.0 + EXECUTION LOGS + SIGNED WEBHOOKS ====================
ALTER TABLE automation_tasks
    ADD COLUMN IF NOT EXISTS schedule_preset TEXT NOT NULL DEFAULT 'custom',
    ADD COLUMN IF NOT EXISTS webhook_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS last_status TEXT NOT NULL DEFAULT 'idle',
    ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS automation_runs (
    id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL REFERENCES automation_tasks(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    trace_id TEXT NOT NULL DEFAULT '',
    trigger_type TEXT NOT NULL DEFAULT 'cron', -- cron | manual
    status TEXT NOT NULL DEFAULT 'running',    -- running | success | failed | timeout
    duration_ms INT NOT NULL DEFAULT 0,
    result_summary TEXT NOT NULL DEFAULT '',
    error_msg TEXT NOT NULL DEFAULT '',
    webhook_status TEXT NOT NULL DEFAULT 'skipped', -- success | partial | failed | skipped
    webhook_detail JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_automation_runs_auto ON automation_runs (automation_id, created_at DESC);

-- ==================== 6. CUSTOM SLASH COMMANDS, CROSS-SESSION MEMORY, EMBED CHANNELS ====================
CREATE TABLE IF NOT EXISTS custom_commands (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    prompt_template TEXT NOT NULL,
    kb_ids TEXT[] NOT NULL DEFAULT '{}',
    include_files BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'user-admin',
    category TEXT NOT NULL DEFAULT 'preference', -- profile | preference | fact | todo | interest
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',       -- active | pending | rejected
    source TEXT NOT NULL DEFAULT 'manual',       -- manual | auto | imported
    embedding vector(1024),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_memories_user ON user_memories (user_id, status);

CREATE TABLE IF NOT EXISTS embed_channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    publish_token TEXT NOT NULL UNIQUE,
    allowed_origins JSONB NOT NULL DEFAULT '["*"]'::jsonb,
    primary_color TEXT NOT NULL DEFAULT '#165DFF',
    page_title TEXT NOT NULL DEFAULT 'CorpDock AI 助手',
    welcome_message TEXT NOT NULL DEFAULT '你好！有什么可以帮你？',
    widget_position TEXT NOT NULL DEFAULT 'bottom-right',
    rate_limit_per_min INT NOT NULL DEFAULT 30,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    total_sessions INT NOT NULL DEFAULT 0,
    total_messages INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==================== 7. WEKNORA DEEP RAG (Tags, URL, FAQ Dedup/Negatives, Lightweight PG Knowledge Graph) ====================
ALTER TABLE kb_documents
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS source_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS custom_separator TEXT NOT NULL DEFAULT '';

ALTER TABLE kb_chunks
    ADD COLUMN IF NOT EXISTS content_hash TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS is_recommended BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS tag_name TEXT NOT NULL DEFAULT '未分类';

CREATE INDEX IF NOT EXISTS idx_kb_chunks_hash ON kb_chunks (kb_id, content_hash);

CREATE TABLE IF NOT EXISTS kb_entities (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'concept',
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kb_entities_kb ON kb_entities (kb_id);

CREATE TABLE IF NOT EXISTS kb_relations (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    source_entity TEXT NOT NULL,
    relation TEXT NOT NULL,
    target_entity TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kb_relations_kb ON kb_relations (kb_id);

-- ==================== 8. SESSION FORK / PIN / PERMISSION MODE + TRACE FEEDBACK ====================
ALTER TABLE sessions
    ADD COLUMN IF NOT EXISTS parent_session_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS permission_mode TEXT NOT NULL DEFAULT 'default_safe';

ALTER TABLE traces
    ADD COLUMN IF NOT EXISTS feedback_rating TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS feedback_note TEXT NOT NULL DEFAULT '';
