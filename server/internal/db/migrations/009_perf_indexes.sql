-- CorpDock v0.1.8 Production PostgreSQL 17 Performance Indexes
-- All statements are idempotent (IF NOT EXISTS) and safe for online re-runs.

-- 1. HNSW Approximate Nearest-Neighbor Vector Index on kb_chunks (1024d cosine similarity)
CREATE INDEX IF NOT EXISTS idx_kb_chunks_embedding_hnsw
    ON kb_chunks USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- 2. GIN Array Indexes accelerating department RBAC pre-filtering (allowed_dept_ids && $1::text[])
CREATE INDEX IF NOT EXISTS idx_kb_allowed_depts_gin ON knowledge_bases USING gin (allowed_dept_ids);
CREATE INDEX IF NOT EXISTS idx_wiki_spaces_allowed_depts_gin ON wiki_spaces USING gin (allowed_dept_ids);
CREATE INDEX IF NOT EXISTS idx_agents_allowed_depts_gin ON agents USING gin (allowed_dept_ids);
CREATE INDEX IF NOT EXISTS idx_skills_allowed_depts_gin ON skills USING gin (allowed_dept_ids);

-- 3. Hot Composite B-Tree Indexes for Sessions, Artifacts, Documents, Traces, Audit & IM Bindings
CREATE INDEX IF NOT EXISTS idx_kb_documents_kb_created ON kb_documents (kb_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user_pin_upd ON sessions (user_id, pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_agent ON sessions (agent_id);
CREATE INDEX IF NOT EXISTS idx_sessions_channel_upd ON sessions (channel, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_session_created ON artifacts (session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_created ON artifacts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traces_user_created ON traces (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_im_bindings_user_plat ON user_im_bindings (user_id, platform);

-- 4. pg_trgm GIN Full-Text Substring Indexes accelerating cross-session search, Wiki search & global ⌘K
CREATE INDEX IF NOT EXISTS idx_session_events_content_trgm ON session_events USING gin (content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_wiki_pages_title_trgm ON wiki_pages USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_wiki_pages_content_trgm ON wiki_pages USING gin (content_md gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_kb_documents_filename_trgm ON kb_documents USING gin (filename gin_trgm_ops);
