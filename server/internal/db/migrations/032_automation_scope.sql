-- Legacy and seeded tasks were executed by user-admin. Keep those tasks
-- company-admin only, even when their Agent is shared with every department.
-- Keep the original identity after a user is deleted so execution fails closed.
ALTER TABLE automation_tasks
    ADD COLUMN IF NOT EXISTS creator_user_id TEXT NOT NULL DEFAULT 'user-admin',
    ADD COLUMN IF NOT EXISTS owner_dept_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS schedule_error TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_automation_tasks_scope ON automation_tasks (owner_dept_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_tasks_due ON automation_tasks (next_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_automation_runs_running ON automation_runs (automation_id,created_at) WHERE status='running';
