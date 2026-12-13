-- Migration 017: Department-Scoped Team Prompt Preset Library
CREATE TABLE IF NOT EXISTS team_prompt_presets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '团队常用',
    description TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    allowed_dept_ids TEXT[] NOT NULL DEFAULT ARRAY['dept-root'],
    created_by TEXT NOT NULL DEFAULT '',
    created_by_name TEXT NOT NULL DEFAULT '',
    use_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_team_prompt_presets_updated ON team_prompt_presets (use_count DESC, updated_at DESC);
