-- CorpDock v2.0.0 Migration: Pluggable Multi-Strategy Parent-Child Chunking, Multimodal VLM/Audio Processing,
-- Per-KB Parser Engine Rules, Customizable Knowledge Graph Config, and Advanced HyDE/Rerank Recall Pipeline.

-- ==================== 1. KNOWLEDGE BASE V2 FULL CONFIGURATION ====================
ALTER TABLE knowledge_bases
    ADD COLUMN IF NOT EXISTS index_rag BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS index_wiki BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS embedding_model_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS llm_model_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS rerank_model_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS vlm_model_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS asr_model_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS parser_engine_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS chunking_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS image_processing_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS audio_processing_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS graph_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS advanced_config JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ==================== 2. HIERARCHICAL PARENT-CHILD, MULTIMODAL IMAGE & SYNTHETIC QUESTION CHUNKS ====================
ALTER TABLE kb_chunks
    ADD COLUMN IF NOT EXISTS chunk_type TEXT NOT NULL DEFAULT 'text',
    ADD COLUMN IF NOT EXISTS parent_chunk_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS image_object_key TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS context_header TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_kb_chunks_parent ON kb_chunks (kb_id, parent_chunk_id) WHERE parent_chunk_id <> '';
CREATE INDEX IF NOT EXISTS idx_kb_chunks_type ON kb_chunks (kb_id, chunk_type);
