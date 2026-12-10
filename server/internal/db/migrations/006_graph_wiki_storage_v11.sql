-- CorpDock v1.1.0 Migration: Mainstream S3 Object Storage (RustFS), WeKnora-Grade LLM Knowledge Graph + LightRAG, Dual-Source Living Wiki Center

-- ==================== 1. OBJECT STORAGE COLUMNS (RUSTFS / S3 / OSS / COS / R2 / LOCAL) ====================
ALTER TABLE kb_documents
    ADD COLUMN IF NOT EXISTS object_key TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS object_size BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT '';

ALTER TABLE artifacts
    ADD COLUMN IF NOT EXISTS object_key TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT '';

ALTER TABLE skills
    ADD COLUMN IF NOT EXISTS bundle_object_key TEXT NOT NULL DEFAULT '';

-- ==================== 2. ENHANCED KNOWLEDGE GRAPH (WEKNORA LLM EXTRACTION + 2-HOP GRAPHRAG + LIGHTRAG) ====================
ALTER TABLE knowledge_bases
    ADD COLUMN IF NOT EXISTS graph_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS graph_mode TEXT NOT NULL DEFAULT 'llm',
    ADD COLUMN IF NOT EXISTS graph_custom_instructions TEXT NOT NULL DEFAULT '';

-- Allow manual entities & relations without requiring a parent document row
ALTER TABLE kb_entities
    ALTER COLUMN doc_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    ADD COLUMN IF NOT EXISTS source_chunk_ids TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS extraction_mode TEXT NOT NULL DEFAULT 'rule';

ALTER TABLE kb_relations
    ALTER COLUMN doc_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    ADD COLUMN IF NOT EXISTS source_chunk_ids TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS extraction_mode TEXT NOT NULL DEFAULT 'rule';

CREATE INDEX IF NOT EXISTS idx_kb_entities_kb_lower_name ON kb_entities (kb_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_kb_relations_src_dst ON kb_relations (kb_id, lower(source_entity), lower(target_entity));

-- ==================== 3. DUAL-SOURCE ENTERPRISE LIVING WIKI (KB WIKI + PRIVATE CODE DEEPWIKI) ====================
CREATE TABLE IF NOT EXISTS wiki_spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT 'kb', -- kb | code | manual
    kb_id TEXT DEFAULT NULL REFERENCES knowledge_bases(id) ON DELETE SET NULL,
    code_repo_name TEXT NOT NULL DEFAULT '',
    code_object_key TEXT NOT NULL DEFAULT '',
    code_local_path TEXT NOT NULL DEFAULT '',
    granularity TEXT NOT NULL DEFAULT 'standard', -- focused | standard | exhaustive
    auto_generate BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'idle', -- idle | generating | ready | failed
    progress_note TEXT NOT NULL DEFAULT '',
    page_count INT NOT NULL DEFAULT 0,
    last_generated_at TIMESTAMPTZ,
    allowed_dept_ids TEXT[] NOT NULL DEFAULT ARRAY['dept-root'],
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wiki_pages (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES wiki_spaces(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    parent_slug TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    page_type TEXT NOT NULL DEFAULT 'concept', -- overview | architecture | module | policy | guide | concept | reference
    summary TEXT NOT NULL DEFAULT '',
    content_md TEXT NOT NULL DEFAULT '',
    mermaid_count INT NOT NULL DEFAULT 0,
    source_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    outbound_links TEXT[] NOT NULL DEFAULT '{}',
    is_human_edited BOOLEAN NOT NULL DEFAULT FALSE,
    last_edit_source TEXT NOT NULL DEFAULT 'pipeline', -- pipeline | user | agent | revert
    last_editor TEXT NOT NULL DEFAULT 'CorpDock Wiki Engine',
    revision INT NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (space_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_wiki_pages_space ON wiki_pages (space_id, sort_order, title);

CREATE TABLE IF NOT EXISTS wiki_revisions (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
    space_id TEXT NOT NULL REFERENCES wiki_spaces(id) ON DELETE CASCADE,
    revision INT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    content_md TEXT NOT NULL DEFAULT '',
    edit_source TEXT NOT NULL DEFAULT 'pipeline',
    editor TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (page_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_wiki_revisions_page ON wiki_revisions (page_id, revision DESC);
