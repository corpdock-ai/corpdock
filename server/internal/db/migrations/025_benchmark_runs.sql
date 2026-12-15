-- CorpDock v0.1.214: Persistent RAG/Embedding/Parser Benchmark Runs & A/B Comparison History

CREATE TABLE IF NOT EXISTS benchmark_runs (
    id TEXT PRIMARY KEY,
    dataset_id TEXT NOT NULL,
    dataset_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'rag',
    run_label TEXT NOT NULL DEFAULT '',
    git_commit TEXT NOT NULL DEFAULT '',
    embedding_model TEXT NOT NULL DEFAULT '',
    embedding_base_url TEXT NOT NULL DEFAULT '',
    rerank_model TEXT NOT NULL DEFAULT '',
    chat_model TEXT NOT NULL DEFAULT '',
    parser_engine TEXT NOT NULL DEFAULT '',
    chunk_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'completed',
    total_cases INT NOT NULL DEFAULT 0,
    passed_cases INT NOT NULL DEFAULT 0,
    pass_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
    recall_at_5 DOUBLE PRECISION NOT NULL DEFAULT 0,
    mrr DOUBLE PRECISION NOT NULL DEFAULT 0,
    answer_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    citation_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
    avg_latency_ms BIGINT NOT NULL DEFAULT 0,
    p95_latency_ms BIGINT NOT NULL DEFAULT 0,
    ingest_ms BIGINT NOT NULL DEFAULT 0,
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    case_results JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT 'user-admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_benchmark_runs_dataset_created
    ON benchmark_runs (dataset_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_benchmark_runs_embedding_created
    ON benchmark_runs (embedding_model, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_benchmark_runs_label_created
    ON benchmark_runs (run_label, created_at DESC);
