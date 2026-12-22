ALTER TABLE kb_documents ADD COLUMN IF NOT EXISTS upload_lease_until timestamptz;
CREATE INDEX IF NOT EXISTS kb_pending_uploads ON kb_documents (upload_lease_until,created_at)
WHERE upload_lease_until IS NOT NULL AND status IN ('pending','indexing');

CREATE OR REPLACE FUNCTION guard_background_upload() RETURNS trigger AS $$
BEGIN
  IF OLD.upload_lease_until IS NOT NULL AND OLD.status IN ('pending','indexing')
     AND NEW.kb_id IS DISTINCT FROM OLD.kb_id THEN
    RAISE EXCEPTION '文档正在后台处理，请完成后再移动';
  END IF;
  IF NEW.status = 'indexed' THEN
    NEW.upload_lease_until := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS guard_background_upload ON kb_documents;
CREATE TRIGGER guard_background_upload BEFORE UPDATE OF kb_id, status ON kb_documents
FOR EACH ROW EXECUTE FUNCTION guard_background_upload();
