-- Up Migration

-- Set when a batch closes, because its photos are removed from the database once their files are gone.
ALTER TABLE app.upload_batches ADD COLUMN photo_count integer CHECK (photo_count >= 0);

-- Lets the API send final photos as a ZIP file without reading them first.
ALTER TABLE app.stored_objects ADD COLUMN crc32 bigint CHECK (crc32 BETWEEN 0 AND 4294967295);
-- Final photos made before this have no checksum. They can be made again from the originals.
UPDATE app.stored_objects SET delete_after = now() WHERE kind = 'output' AND deleted_at IS NULL AND delete_after IS NULL;

-- Starts deleting a batch: nobody can open it any more, running jobs lose their claim, and its files
-- become due for deletion. Repeating it changes nothing.
CREATE FUNCTION app.close_batch(p_batch_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_archives uuid[];
BEGIN
  -- Every function locks the user's row first, so none of them can wait for each other in a circle.
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  UPDATE app.upload_batches SET status = 'deleting',
      photo_count = (SELECT count(*) FROM app.images WHERE batch_id = p_batch_id)
    WHERE id = p_batch_id AND status IN ('open', 'submitted');
  IF NOT FOUND THEN RETURN; END IF;

  DELETE FROM app.processing_jobs WHERE batch_id = p_batch_id;
  SELECT array_agg(object_id) INTO v_archives FROM app.uploads WHERE batch_id = p_batch_id AND status = 'extracting';
  PERFORM app.reject_upload(p_batch_id, upload_key, object_id, 'batch_closed') FROM app.uploads
    WHERE batch_id = p_batch_id AND status IN ('uploading', 'extracting');
  -- A file still being received keeps its own deletion time. Deleting it now could happen before it is
  -- completely stored, and leave it behind.
  UPDATE app.stored_objects SET delete_after = now()
    WHERE batch_id = p_batch_id AND deleted_at IS NULL AND (delete_after IS NULL OR id = ANY (v_archives));
  -- Face positions are not needed any more, whatever happens to the files.
  UPDATE app.images SET detection = NULL, crop = NULL, auto_crop = NULL WHERE batch_id = p_batch_id;
END $$;

-- Reports batches as deleted, but only those whose files storage has confirmed to be gone. Also removes
-- file names and everything else known about their photos. Returns the number of batches.
CREATE FUNCTION app.finish_deleted_batches() RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch_id uuid;
  v_count integer := 0;
BEGIN
  FOR v_batch_id IN
    SELECT id FROM app.upload_batches b
    WHERE status = 'deleting'
      AND NOT EXISTS (SELECT 1 FROM app.stored_objects o WHERE o.batch_id = b.id AND o.deleted_at IS NULL)
    FOR NO KEY UPDATE SKIP LOCKED
  LOOP
    DELETE FROM app.uploads WHERE batch_id = v_batch_id;
    DELETE FROM app.stored_objects WHERE batch_id = v_batch_id;
    DELETE FROM app.images WHERE batch_id = v_batch_id;
    UPDATE app.upload_batches SET status = 'deleted', deleted_at = now() WHERE id = v_batch_id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- Down Migration
DROP FUNCTION app.finish_deleted_batches();
DROP FUNCTION app.close_batch(uuid);
ALTER TABLE app.stored_objects DROP COLUMN crc32;
ALTER TABLE app.upload_batches DROP COLUMN photo_count;
