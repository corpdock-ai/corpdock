ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS processing_finished_at timestamptz;

CREATE OR REPLACE FUNCTION stamp_document_processing() RETURNS trigger AS $$
BEGIN
  NEW.processing_finished_at := CASE WHEN NEW.status IN ('indexed','failed','error')
    THEN clock_timestamp() ELSE NULL END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS document_processing_time ON kb_documents;
CREATE TRIGGER document_processing_time BEFORE INSERT OR UPDATE OF status ON kb_documents
FOR EACH ROW EXECUTE FUNCTION stamp_document_processing();

CREATE INDEX IF NOT EXISTS kb_documents_recent_processing
ON kb_documents ((COALESCE(processing_finished_at, created_at)) DESC)
WHERE status IN ('indexed','failed','error');
