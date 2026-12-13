-- 019_agent_generation_params.sql
-- Per-agent LLM generation controls (temperature & max_output_tokens) passed directly to Eino ChatModel.

ALTER TABLE agents ADD COLUMN IF NOT EXISTS temperature REAL NOT NULL DEFAULT 0.3;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS max_output_tokens INT NOT NULL DEFAULT 4096;
