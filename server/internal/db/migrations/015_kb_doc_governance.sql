-- 015_kb_doc_governance.sql: Policy document responsible owner & periodic review expiry reminders
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS owner_name TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS review_due_at TIMESTAMPTZ;
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS last_reviewed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_kb_documents_review_due ON kb_documents (review_due_at) WHERE review_due_at IS NOT NULL;
