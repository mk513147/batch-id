-- Up Migration

-- One row per file the user sends. Retries reuse the same key, so they return the same result.
CREATE TABLE app.uploads (
  batch_id uuid NOT NULL,
  upload_key uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('photo', 'archive')),
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 255),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  -- Known for photos only. Storage verifies it while receiving the file.
  content_sha256 bytea CHECK (octet_length(content_sha256) = 32),
  status text NOT NULL CHECK (status IN ('uploading', 'extracting', 'accepted', 'rejected')),
  -- Keep in step with rejectionSchema in packages/contracts.
  rejection text CHECK (rejection IN (
    'unsupported_type', 'file_too_large', 'checksum_mismatch', 'duplicate', 'batch_limit', 'period_limit',
    'batch_too_large', 'batch_closed', 'cancelled', 'timed_out', 'invalid_archive', 'archive_too_large',
    'archive_too_many_files', 'no_photos', 'processing_failed')),
  accepted_count integer NOT NULL DEFAULT 0 CHECK (accepted_count >= 0),
  -- Files refused inside an archive: [{"name": ..., "reason": ...}]
  rejected_files jsonb NOT NULL DEFAULT '[]',
  -- The file written by the latest attempt. An older attempt can no longer finish the upload.
  object_id uuid REFERENCES app.stored_objects (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, upload_key),
  FOREIGN KEY (batch_id, user_id) REFERENCES app.upload_batches (id, user_id),
  CHECK ((status = 'rejected') = (rejection IS NOT NULL)),
  CHECK ((status = 'accepted') = (accepted_count > 0)),
  CHECK (kind = 'archive' OR content_sha256 IS NOT NULL)
);
CREATE INDEX uploads_unfinished ON app.uploads (object_id) WHERE status = 'uploading';

-- A stored_objects row is created before its file is written, with delete_after already set. Linking
-- the file to a photo clears delete_after, so files of failed uploads are always cleaned up.

-- Ends an unfinished upload and returns its quota. False if a newer attempt or result replaced it.
CREATE FUNCTION app.reject_upload(
  p_batch_id uuid, p_upload_key uuid, p_object_id uuid, p_rejection text, p_rejected_files jsonb DEFAULT '[]'
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  UPDATE app.uploads SET status = 'rejected', rejection = p_rejection, rejected_files = p_rejected_files
    WHERE batch_id = p_batch_id AND upload_key = p_upload_key
      AND object_id IS NOT DISTINCT FROM p_object_id AND status IN ('uploading', 'extracting');
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM app.settle_quota(id, 0) FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = p_upload_key AND status = 'open';
  RETURN true;
END $$;

-- Checks the plan's limits, holds quota for a photo and registers the file about to be written.
-- Outcomes: ok, not_found, batch_closed, done (already finished, or rejected by this call).
CREATE FUNCTION app.begin_upload(
  p_user_id uuid, p_batch_id uuid, p_upload_key uuid, p_kind text, p_name text, p_bytes bigint, p_sha256 bytea,
  p_storage_key text, OUT outcome text, OUT object_id uuid
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c_time_allowed CONSTANT interval := '1 hour';
  v_batch app.upload_batches;
  v_plan app.plans;
  v_rejection text;
  v_quota record;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN outcome := 'not_found'; RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM app.uploads u
    WHERE u.batch_id = p_batch_id AND u.upload_key = p_upload_key AND u.status IN ('extracting', 'accepted')
  ) THEN
    outcome := 'done'; RETURN;
  END IF;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN outcome := 'batch_closed'; RETURN; END IF;

  SELECT p.* INTO STRICT v_plan FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL;

  INSERT INTO app.uploads AS u
      (batch_id, upload_key, user_id, kind, original_name, byte_size, content_sha256, status)
    VALUES (p_batch_id, p_upload_key, p_user_id, p_kind, p_name, p_bytes, p_sha256, 'uploading')
    ON CONFLICT (batch_id, upload_key) DO UPDATE
      SET kind = excluded.kind, original_name = excluded.original_name, byte_size = excluded.byte_size,
          content_sha256 = excluded.content_sha256, status = 'uploading', rejection = NULL,
          rejected_files = '[]', object_id = NULL;

  IF p_kind = 'photo' AND p_bytes > v_plan.max_file_bytes THEN
    v_rejection := 'file_too_large';
  ELSIF p_kind = 'photo' AND EXISTS (
    SELECT 1 FROM app.images i WHERE i.batch_id = p_batch_id AND i.content_sha256 = p_sha256
  ) THEN
    v_rejection := 'duplicate';
  ELSIF (SELECT sum(u.byte_size) FROM app.uploads u WHERE u.batch_id = p_batch_id AND u.status <> 'rejected')
      > v_plan.max_upload_bytes THEN
    v_rejection := 'batch_too_large';
  ELSIF p_kind = 'photo' THEN
    -- The worker reserves quota for archives, once it has counted the photos inside.
    SELECT * INTO v_quota FROM app.reserve_quota(p_user_id, p_batch_id, p_upload_key, 1, c_time_allowed);
    IF v_quota.outcome = 'in_progress' THEN
      -- A retry takes over the quota held by the attempt it replaces.
      UPDATE app.quota_reservations SET expires_at = now() + c_time_allowed WHERE id = v_quota.reservation_id;
    ELSIF v_quota.outcome <> 'ok' THEN
      v_rejection := v_quota.outcome;
    END IF;
  END IF;

  IF v_rejection IS NOT NULL THEN
    PERFORM app.reject_upload(p_batch_id, p_upload_key, NULL, v_rejection);
    outcome := 'done';
    RETURN;
  END IF;

  INSERT INTO app.stored_objects (user_id, batch_id, kind, storage_key, byte_size, delete_after)
    VALUES (p_user_id, p_batch_id, CASE p_kind WHEN 'photo' THEN 'original' ELSE 'archive' END,
            p_storage_key, p_bytes, now() + c_time_allowed)
    RETURNING id INTO object_id;
  UPDATE app.uploads u SET object_id = begin_upload.object_id
    WHERE u.batch_id = p_batch_id AND u.upload_key = p_upload_key;
  outcome := 'ok';
END $$;

-- Accepts a stored file: a photo joins the batch, an archive is queued for the worker.
-- True if the file is now in use. False means the caller must delete it.
CREATE FUNCTION app.finish_upload(p_batch_id uuid, p_upload_key uuid, p_object_id uuid, p_format text)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_upload app.uploads;
  v_image_id uuid;
  v_rejection text;
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  SELECT * INTO v_upload FROM app.uploads
    WHERE batch_id = p_batch_id AND upload_key = p_upload_key AND object_id = p_object_id AND status = 'uploading';
  IF NOT FOUND THEN RETURN false; END IF;

  -- Locked, so cleanup cannot delete the file while it is being accepted.
  PERFORM 1 FROM app.stored_objects
    WHERE id = p_object_id AND deleted_at IS NULL AND delete_after > now() FOR UPDATE;
  IF NOT FOUND THEN
    v_rejection := 'timed_out';
  ELSIF NOT EXISTS (
    SELECT 1 FROM app.upload_batches WHERE id = p_batch_id AND status = 'open' AND expires_at > now()
  ) THEN
    v_rejection := 'batch_closed';
  ELSIF v_upload.kind = 'photo' THEN
    IF EXISTS (
      SELECT 1 FROM app.images WHERE batch_id = p_batch_id AND content_sha256 = v_upload.content_sha256
    ) THEN
      v_rejection := 'duplicate';
    ELSIF (
      SELECT app.settle_quota(id, 1) FROM app.quota_reservations
      WHERE batch_id = p_batch_id AND upload_key = p_upload_key
    ) IS DISTINCT FROM 'ok' THEN
      v_rejection := 'timed_out';
    END IF;
  END IF;
  IF v_rejection IS NOT NULL THEN
    PERFORM app.reject_upload(p_batch_id, p_upload_key, p_object_id, v_rejection);
    RETURN false;
  END IF;

  IF v_upload.kind = 'photo' THEN
    INSERT INTO app.images (batch_id, user_id, original_name, format, content_sha256)
      VALUES (p_batch_id, v_upload.user_id, v_upload.original_name, p_format, v_upload.content_sha256)
      RETURNING id INTO v_image_id;
    UPDATE app.stored_objects SET image_id = v_image_id, format = p_format, delete_after = NULL WHERE id = p_object_id;
    UPDATE app.uploads SET status = 'accepted', accepted_count = 1
      WHERE batch_id = p_batch_id AND upload_key = p_upload_key;
  ELSE
    -- The worker deletes the archive after extraction. This is the limit if it never runs.
    UPDATE app.stored_objects SET format = p_format, delete_after = now() + interval '1 day' WHERE id = p_object_id;
    UPDATE app.uploads SET status = 'extracting' WHERE batch_id = p_batch_id AND upload_key = p_upload_key;
    INSERT INTO app.processing_jobs (batch_id, kind, payload)
      VALUES (p_batch_id, 'extract_archive', jsonb_build_object('uploadKey', p_upload_key));
  END IF;
  RETURN true;
END $$;

-- Adds the photos extracted from an archive, charges them and closes the upload, all or nothing.
-- p_photos: [{"objectId", "name", "format", "sha256" (hex)}]. The quota must already be reserved.
CREATE FUNCTION app.finish_extraction(p_batch_id uuid, p_upload_key uuid, p_photos jsonb, p_rejected_files jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_upload app.uploads;
  v_photo record;
  v_image_id uuid;
  v_accepted integer := 0;
  v_rejected jsonb := p_rejected_files;
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  SELECT * INTO v_upload FROM app.uploads WHERE batch_id = p_batch_id AND upload_key = p_upload_key;
  IF v_upload.status IS DISTINCT FROM 'extracting' THEN RAISE EXCEPTION 'upload is not being extracted'; END IF;

  FOR v_photo IN
    SELECT * FROM jsonb_to_recordset(p_photos) AS p ("objectId" uuid, name text, format text, sha256 text)
  LOOP
    INSERT INTO app.images (batch_id, user_id, original_name, format, content_sha256)
      VALUES (p_batch_id, v_upload.user_id, v_photo.name, v_photo.format, decode(v_photo.sha256, 'hex'))
      ON CONFLICT (batch_id, content_sha256) DO NOTHING RETURNING id INTO v_image_id;
    IF v_image_id IS NULL THEN
      v_rejected := v_rejected || jsonb_build_array(jsonb_build_object('name', v_photo.name, 'reason', 'duplicate'));
      UPDATE app.stored_objects SET delete_after = now() WHERE id = v_photo."objectId";
      CONTINUE;
    END IF;
    UPDATE app.stored_objects SET image_id = v_image_id, format = v_photo.format, delete_after = NULL
      WHERE id = v_photo."objectId" AND batch_id = p_batch_id AND deleted_at IS NULL AND delete_after > now();
    IF NOT FOUND THEN RAISE EXCEPTION 'extracted file is no longer available'; END IF;
    v_accepted := v_accepted + 1;
  END LOOP;

  IF v_accepted = 0 THEN
    PERFORM app.reject_upload(p_batch_id, p_upload_key, v_upload.object_id, 'no_photos', v_rejected);
    RETURN;
  END IF;
  IF (
    SELECT app.settle_quota(id, v_accepted) FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = p_upload_key
  ) IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'quota reservation expired';
  END IF;
  UPDATE app.uploads SET status = 'accepted', accepted_count = v_accepted, rejected_files = v_rejected
    WHERE batch_id = p_batch_id AND upload_key = p_upload_key;
END $$;

-- Down Migration
DROP FUNCTION app.finish_extraction(uuid, uuid, jsonb, jsonb);
DROP FUNCTION app.finish_upload(uuid, uuid, uuid, text);
DROP FUNCTION app.begin_upload(uuid, uuid, uuid, text, text, bigint, bytea, text);
DROP FUNCTION app.reject_upload(uuid, uuid, uuid, text, jsonb);
DROP TABLE app.uploads;
