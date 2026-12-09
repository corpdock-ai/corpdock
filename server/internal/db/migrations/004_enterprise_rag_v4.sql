-- CorpDock v0.4.0: Enterprise Agentic RAG (pg_trgm Chinese Hybrid, Header-Aware Chunking, RRF/MMR, Rerank, FAQ & RAGFlow Adapter)

-- 1. Enable PostgreSQL 17 built-in trigram extension (0 extra containers, fast Chinese substring & fuzzy recall)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. WeKnora-grade per-KB RAG Configuration
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS kb_type TEXT NOT NULL DEFAULT 'document'; -- document | faq
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS chunk_size INT NOT NULL DEFAULT 600;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS chunk_overlap INT NOT NULL DEFAULT 100;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS retrieval_mode TEXT NOT NULL DEFAULT 'hybrid'; -- hybrid | vector | keyword
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS vector_weight DOUBLE PRECISION NOT NULL DEFAULT 0.65;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS keyword_weight DOUBLE PRECISION NOT NULL DEFAULT 0.35;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS similarity_threshold DOUBLE PRECISION NOT NULL DEFAULT 0.18;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS rerank_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS mmr_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS mmr_lambda DOUBLE PRECISION NOT NULL DEFAULT 0.7;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS faq_score_boost DOUBLE PRECISION NOT NULL DEFAULT 1.25;
ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS external_dataset_id TEXT NOT NULL DEFAULT '';

-- 3. Enrich kb_documents with summary, headings TOC, doc_type, char_count & tags (for kb_list_docs / kb_read_doc)
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS headings JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS doc_type TEXT NOT NULL DEFAULT 'document'; -- document | faq
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS char_count INT NOT NULL DEFAULT 0;
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- 4. Enrich kb_chunks with heading_path breadcrumbs, metadata JSONB & enabled toggle
ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS heading_path TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- 5. Fast Chinese trigram GIN index for hybrid keyword recall
CREATE INDEX IF NOT EXISTS idx_kb_chunks_trgm ON kb_chunks USING gin (content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc_idx ON kb_chunks(doc_id, chunk_index);
