-- CorpDock v0.3.0: Real Enterprise Runtime, Billing Ledger, MCP Tool Discovery & HITL Approvals

-- 1. Real per-model pricing (USD per 1M tokens)
ALTER TABLE model_providers ADD COLUMN IF NOT EXISTS input_price_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0.28;
ALTER TABLE model_providers ADD COLUMN IF NOT EXISTS output_price_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0.42;
ALTER TABLE model_providers ADD COLUMN IF NOT EXISTS cached_input_price_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0.028;

-- 2. Enterprise Prepaid Credit Wallet
CREATE TABLE IF NOT EXISTS enterprise_wallets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '企业默认积分池',
    balance_credits DOUBLE PRECISION NOT NULL DEFAULT 10000.0,
    total_recharged_credits DOUBLE PRECISION NOT NULL DEFAULT 10000.0,
    total_consumed_credits DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    credits_per_usd DOUBLE PRECISION NOT NULL DEFAULT 1000.0,
    low_balance_alert DOUBLE PRECISION NOT NULL DEFAULT 500.0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Immutable Billing & Credit Metering Ledger
CREATE TABLE IF NOT EXISTS billing_ledger (
    id TEXT PRIMARY KEY,
    wallet_id TEXT NOT NULL DEFAULT 'wallet-default',
    tx_type TEXT NOT NULL DEFAULT 'consumption', -- consumption | recharge
    trace_id TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL DEFAULT '',
    department_id TEXT NOT NULL DEFAULT '',
    agent_id TEXT NOT NULL DEFAULT '',
    model_provider_id TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL DEFAULT '',
    prompt_tokens INT NOT NULL DEFAULT 0,
    completion_tokens INT NOT NULL DEFAULT 0,
    cached_tokens INT NOT NULL DEFAULT 0,
    total_tokens INT NOT NULL DEFAULT 0,
    cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    credits_delta DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    balance_after DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_billing_ledger_created ON billing_ledger(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_ledger_user ON billing_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_ledger_dept ON billing_ledger(department_id, created_at DESC);

-- 4. Enrich Traces with real version, model, split tokens & USD cost
ALTER TABLE traces ADD COLUMN IF NOT EXISTS version_tag TEXT NOT NULL DEFAULT 'V1.0';
ALTER TABLE traces ADD COLUMN IF NOT EXISTS model_id TEXT NOT NULL DEFAULT '';
ALTER TABLE traces ADD COLUMN IF NOT EXISTS prompt_tokens INT NOT NULL DEFAULT 0;
ALTER TABLE traces ADD COLUMN IF NOT EXISTS completion_tokens INT NOT NULL DEFAULT 0;
ALTER TABLE traces ADD COLUMN IF NOT EXISTS cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0;

-- 5. MCP Connectors live tool discovery cache & sync state
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS discovered_tools JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS last_status TEXT NOT NULL DEFAULT 'untested';
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS last_error TEXT NOT NULL DEFAULT '';

-- 6. Real HITL High-Risk Tool Approval Queue
CREATE TABLE IF NOT EXISTS approval_requests (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL DEFAULT 'user-admin',
    connector_id TEXT NOT NULL DEFAULT '',
    tool_name TEXT NOT NULL,
    tool_args TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
    reviewer_id TEXT NOT NULL DEFAULT '',
    tool_output TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_approvals_session ON approval_requests(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approval_requests(status, created_at DESC);
