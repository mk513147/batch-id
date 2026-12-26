-- Up Migration

-- Removes everything that only the image worker used. Batches it processed keep their finished photos and become
-- ordinary batches. Its other files are deleted by the next cleanup, which cannot be undone, so there is no way
-- back from this migration.

-- Saving a photo again stays free in batches it was once uploaded to.
UPDATE app.quota_reservations q SET upload_key = app.photo_key(u.content_sha256)
  FROM app.uploads u
  WHERE u.batch_id = q.batch_id AND u.upload_key = q.upload_key AND u.kind = 'photo' AND u.status = 'accepted'
    AND NOT EXISTS (
      SELECT 1 FROM app.quota_reservations o
      WHERE o.batch_id = q.batch_id AND o.upload_key = app.photo_key(u.content_sha256));
DROP TABLE app.processing_jobs, app.uploads;

-- Files still being received keep their own deletion time.
UPDATE app.stored_objects SET delete_after = now() WHERE kind <> 'output' AND deleted_at IS NULL AND delete_after IS NULL;
UPDATE app.stored_objects SET image_id = NULL, format = NULL WHERE kind <> 'output';

-- Uploaded photos without a finished version. Photos saved by the browser have no format.
CREATE TEMPORARY TABLE unfinished ON COMMIT DROP AS
  SELECT id FROM app.images i
  WHERE format IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM app.stored_objects o WHERE o.image_id = i.id AND o.kind = 'output' AND o.delete_after IS NULL);
UPDATE app.stored_objects SET image_id = NULL WHERE image_id IN (SELECT id FROM unfinished);
DELETE FROM app.images WHERE id IN (SELECT id FROM unfinished);

UPDATE app.images SET status = 'ready' WHERE status NOT IN ('ready', 'skipped');
ALTER TABLE app.images
  DROP COLUMN format, DROP COLUMN detection, DROP COLUMN auto_crop, DROP COLUMN error_code,
  ALTER COLUMN status DROP DEFAULT,
  DROP CONSTRAINT images_status_check,
  -- skipped: the user has taken the finished photo out of the batch.
  ADD CONSTRAINT images_status_check CHECK (status IN ('ready', 'skipped'));

UPDATE app.upload_batches SET status = 'open' WHERE status = 'submitted';
ALTER TABLE app.upload_batches
  DROP CONSTRAINT upload_batches_status_check,
  ADD CONSTRAINT upload_batches_status_check CHECK (status IN ('open', 'deleting', 'deleted'));

-- Only finished photos are stored from now on. A file is in use while delete_after is null.
ALTER TABLE app.stored_objects
  DROP COLUMN kind,
  DROP CONSTRAINT stored_objects_format_check,
  ADD CONSTRAINT stored_objects_format_check CHECK (format IN ('jpeg', 'png'));

DROP FUNCTION app.export_batch(uuid, uuid, text, boolean);
DROP FUNCTION app.change_size(uuid, uuid, uuid);
DROP FUNCTION app.realign_photo(uuid, uuid, uuid, jsonb);
DROP FUNCTION app.skip_photo(uuid, uuid, uuid, boolean);
DROP FUNCTION app.reset_crop(uuid, uuid, uuid);
DROP FUNCTION app.save_crops(uuid, uuid, jsonb, boolean);
DROP FUNCTION app.open_for_editing(uuid, uuid);
DROP FUNCTION app.fail_image(uuid, text);
DROP FUNCTION app.submit_batch(uuid, uuid, uuid);
DROP FUNCTION app.finish_extraction(uuid, uuid, jsonb, jsonb);
DROP FUNCTION app.finish_upload(uuid, uuid, uuid, text);
DROP FUNCTION app.begin_upload(uuid, uuid, uuid, text, text, bigint, bytea, text);
DROP FUNCTION app.reject_upload(uuid, uuid, uuid, text, jsonb);

-- The functions below do the same as before, without the parts removed above.

CREATE OR REPLACE FUNCTION app.discard_output(p_image_id uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  UPDATE app.stored_objects SET delete_after = now()
    WHERE image_id = p_image_id AND deleted_at IS NULL AND delete_after IS NULL;
$$;

-- Starts deleting a batch: nobody can open it any more, and its files become due for deletion. Repeating it
-- changes nothing.
CREATE OR REPLACE FUNCTION app.close_batch(p_batch_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Every function locks the user's row first, so none of them can wait for each other in a circle.
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  UPDATE app.upload_batches SET status = 'deleting',
      photo_count = (SELECT count(*) FROM app.images WHERE batch_id = p_batch_id)
    WHERE id = p_batch_id AND status = 'open';
  IF NOT FOUND THEN RETURN; END IF;

  -- A file still being received keeps its own deletion time. Deleting it now could happen before it is
  -- completely stored, and leave it behind.
  UPDATE app.stored_objects SET delete_after = now()
    WHERE batch_id = p_batch_id AND deleted_at IS NULL AND delete_after IS NULL;
  UPDATE app.images SET crop = NULL WHERE batch_id = p_batch_id;
END $$;

CREATE OR REPLACE FUNCTION app.finish_deleted_batches() RETURNS integer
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
    DELETE FROM app.stored_objects WHERE batch_id = v_batch_id;
    DELETE FROM app.images WHERE batch_id = v_batch_id;
    UPDATE app.upload_batches SET status = 'deleted', deleted_at = now() WHERE id = v_batch_id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION app.begin_save(
  p_user_id uuid, p_batch_id uuid, p_sha256 bytea, p_preset_id uuid, p_format text, p_bytes bigint, p_crc32 bigint,
  p_storage_key text, OUT outcome text, OUT object_id uuid, OUT width integer, OUT height integer
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c_time_allowed CONSTANT interval := '1 hour';
  v_batch app.upload_batches;
  v_plan app.plans;
  v_dpi integer;
  v_quota record;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN outcome := 'not_found'; RETURN; END IF;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN outcome := 'batch_closed'; RETURN; END IF;
  IF v_batch.crop_preset_id IS DISTINCT FROM p_preset_id THEN outcome := 'size_changed'; RETURN; END IF;

  SELECT p.* INTO STRICT v_plan FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL;
  IF p_format <> ALL (v_plan.output_formats) THEN outcome := 'format_not_allowed'; RETURN; END IF;

  SELECT width_px, height_px, dpi INTO STRICT width, height, v_dpi FROM app.crop_presets WHERE id = p_preset_id;
  -- No photo needs more than 4 bytes for each pixel, so other files cannot be stored in place of one.
  IF p_bytes > width::bigint * height * 4 + 65536 THEN outcome := 'too_large'; RETURN; END IF;
  -- Counts files still arriving, but not the one that this photo replaces.
  IF p_bytes + (
    SELECT coalesce(sum(o.byte_size), 0) FROM app.stored_objects o LEFT JOIN app.images i ON i.id = o.image_id
    WHERE o.batch_id = p_batch_id AND o.deleted_at IS NULL AND (o.delete_after IS NULL OR o.delete_after > now())
      AND i.content_sha256 IS DISTINCT FROM p_sha256
  ) > v_plan.max_upload_bytes THEN
    outcome := 'batch_too_large'; RETURN;
  END IF;

  SELECT * INTO v_quota FROM app.reserve_quota(p_user_id, p_batch_id, app.photo_key(p_sha256), 1, c_time_allowed);
  IF v_quota.outcome = 'in_progress' THEN
    -- A retry takes over the quota held by the attempt it replaces.
    UPDATE app.quota_reservations SET expires_at = now() + c_time_allowed WHERE id = v_quota.reservation_id;
  ELSIF v_quota.outcome NOT IN ('ok', 'already_done') THEN
    outcome := v_quota.outcome; RETURN;
  END IF;

  INSERT INTO app.stored_objects
      (user_id, batch_id, storage_key, byte_size, format, width_px, height_px, dpi, crc32, delete_after)
    VALUES (p_user_id, p_batch_id, p_storage_key, p_bytes, p_format, width, height, v_dpi, p_crc32,
            now() + c_time_allowed)
    RETURNING id INTO object_id;
  outcome := 'ok';
END $$;
