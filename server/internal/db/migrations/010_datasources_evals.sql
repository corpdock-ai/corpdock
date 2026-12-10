-- CorpDock v0.1.14: Enterprise Read-Only SQL Data Sources & Agent Regression Eval Suites

CREATE TABLE IF NOT EXISTS sql_datasources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    driver TEXT NOT NULL DEFAULT 'postgres',
    encrypted_dsn TEXT NOT NULL,
    masked_dsn TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    allowed_dept_ids TEXT[] NOT NULL DEFAULT '{dept-root}',
    allowed_tables TEXT[] NOT NULL DEFAULT '{}',
    max_rows INT NOT NULL DEFAULT 100,
    timeout_sec INT NOT NULL DEFAULT 10,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_status TEXT NOT NULL DEFAULT 'untested',
    last_tested_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sql_datasources_dept_gin
    ON sql_datasources USING GIN (allowed_dept_ids);

CREATE TABLE IF NOT EXISTS eval_suites (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    model_provider_id TEXT NOT NULL DEFAULT '',
    cases JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by TEXT NOT NULL DEFAULT 'user-admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eval_runs (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL REFERENCES eval_suites(id) ON DELETE CASCADE,
    agent_id TEXT,
    model_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'running',
    total_cases INT NOT NULL DEFAULT 0,
    passed_cases INT NOT NULL DEFAULT 0,
    pass_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
    avg_latency_ms BIGINT NOT NULL DEFAULT 0,
    results JSONB NOT NULL DEFAULT '[]'::jsonb,
    triggered_by TEXT NOT NULL DEFAULT 'user-admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_eval_runs_suite_created
    ON eval_runs (suite_id, created_at DESC);
