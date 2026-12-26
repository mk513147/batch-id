-- Up Migration

-- Photos are processed in the browser, which sends only finished ones. An open batch accepts them until it
-- expires. A photo is identified by the SHA-256 of its original, which never leaves the user's computer.
ALTER TABLE app.images ALTER COLUMN format DROP NOT NULL;

-- Identifies a photo's quota, so saving the same photo again in the same batch is free.
CREATE FUNCTION app.photo_key(p_sha256 bytea) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT encode(substring(p_sha256 FROM 1 FOR 16), 'hex')::uuid
$$;

-- Sets the photo size of an open batch. Finished photos of another size are removed.
-- Outcomes: ok, not_found, batch_closed or unknown_preset.
CREATE FUNCTION app.set_size(p_user_id uuid, p_batch_id uuid, p_preset_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch app.upload_batches;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN RETURN 'batch_closed'; END IF;
  IF v_batch.crop_preset_id = p_preset_id THEN RETURN 'ok'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.crop_presets
    WHERE id = p_preset_id AND removed_at IS NULL AND (user_id IS NULL OR user_id = p_user_id)
  ) THEN
    RETURN 'unknown_preset';
  END IF;
  UPDATE app.upload_batches SET crop_preset_id = p_preset_id WHERE id = p_batch_id;
  PERFORM app.discard_output(id) FROM app.images WHERE batch_id = p_batch_id;
  -- Their shape is that of the old size.
  UPDATE app.images SET crop = NULL WHERE batch_id = p_batch_id;
  RETURN 'ok';
END $$;

-- Checks the plan's limits, holds quota and registers the file about to be written. Also returns the size
-- the photo must have. Outcomes: ok, not_found, batch_closed, size_changed, format_not_allowed, too_large,
-- batch_too_large, batch_limit or period_limit.
CREATE FUNCTION app.begin_save(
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
      (user_id, batch_id, kind, storage_key, byte_size, format, width_px, height_px, dpi, crc32, delete_after)
    VALUES (p_user_id, p_batch_id, 'output', p_storage_key, p_bytes, p_format, width, height, v_dpi, p_crc32,
            now() + c_time_allowed)
    RETURNING id INTO object_id;
  outcome := 'ok';
END $$;

-- Ends a save that failed: returns its quota, unless the photo was charged before, and schedules its file
-- for deletion.
CREATE FUNCTION app.cancel_save(p_batch_id uuid, p_sha256 bytea, p_object_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  UPDATE app.stored_objects SET delete_after = now() WHERE id = p_object_id AND delete_after IS NOT NULL;
  PERFORM app.settle_quota(id, 0) FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = app.photo_key(p_sha256) AND status = 'open';
END $$;

-- Adds a stored photo to its batch, or replaces its earlier version, and charges it the first time.
-- Outcomes: ok, batch_closed, size_changed or timed_out. After any but ok, call cancel_save.
CREATE FUNCTION app.finish_save(
  p_batch_id uuid, p_sha256 bytea, p_object_id uuid, p_preset_id uuid, p_name text, p_width integer, p_height integer,
  p_crop jsonb, p_flags text[], OUT outcome text, OUT image_id uuid
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch app.upload_batches;
  v_charged text;
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id) FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN outcome := 'batch_closed'; RETURN; END IF;
  IF v_batch.crop_preset_id IS DISTINCT FROM p_preset_id THEN outcome := 'size_changed'; RETURN; END IF;
  -- Locked, so cleanup cannot delete the file while it is being accepted.
  PERFORM 1 FROM app.stored_objects
    WHERE id = p_object_id AND deleted_at IS NULL AND delete_after > now() FOR UPDATE;
  IF NOT FOUND THEN outcome := 'timed_out'; RETURN; END IF;
  SELECT app.settle_quota(id, 1) INTO v_charged FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = app.photo_key(p_sha256);
  IF v_charged IS NULL OR v_charged = 'released' THEN outcome := 'timed_out'; RETURN; END IF;

  INSERT INTO app.images AS i
      (batch_id, user_id, original_name, content_sha256, width_px, height_px, status, quality_flags, crop)
    VALUES (p_batch_id, v_batch.user_id, p_name, p_sha256, p_width, p_height, 'ready', p_flags, p_crop)
    ON CONFLICT (batch_id, content_sha256) DO UPDATE
      SET original_name = excluded.original_name, width_px = excluded.width_px, height_px = excluded.height_px,
          status = 'ready', quality_flags = excluded.quality_flags, crop = excluded.crop
    RETURNING i.id INTO image_id;
  PERFORM app.discard_output(image_id);
  UPDATE app.stored_objects o SET image_id = finish_save.image_id, delete_after = NULL WHERE o.id = p_object_id;
  outcome := 'ok';
END $$;

-- Removes a finished photo. Saving it again is free. Outcomes: ok, not_found or batch_closed.
CREATE FUNCTION app.remove_output(p_user_id uuid, p_batch_id uuid, p_image_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch app.upload_batches;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN RETURN 'batch_closed'; END IF;
  UPDATE app.images SET status = 'skipped' WHERE id = p_image_id AND batch_id = p_batch_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  PERFORM app.discard_output(p_image_id);
  RETURN 'ok';
END $$;

-- Down Migration
DROP FUNCTION app.remove_output(uuid, uuid, uuid);
DROP FUNCTION app.finish_save(uuid, bytea, uuid, uuid, text, integer, integer, jsonb, text[]);
DROP FUNCTION app.cancel_save(uuid, bytea, uuid);
DROP FUNCTION app.begin_save(uuid, uuid, bytea, uuid, text, bigint, bigint, text);
DROP FUNCTION app.set_size(uuid, uuid, uuid);
DROP FUNCTION app.photo_key(bytea);
-- The format is unknown for photos saved by the browser. It was only ever informative.
UPDATE app.images SET format = 'jpeg' WHERE format IS NULL;
ALTER TABLE app.images ALTER COLUMN format SET NOT NULL;
