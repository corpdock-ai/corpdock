-- Keep an imported document's relative folder location as metadata only.
ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS source_path TEXT NOT NULL DEFAULT '';
