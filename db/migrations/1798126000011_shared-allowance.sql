-- Up Migration

-- Created by an administrator, who knows whose account it is.
ALTER TABLE app.users ADD COLUMN is_managed boolean NOT NULL DEFAULT false;

-- Set only for accounts that share the free allowance.
ALTER TABLE app.quota_reservations ADD COLUMN device_id uuid;
COMMENT ON COLUMN app.quota_reservations.device_id IS 'Random ID from a cookie of the browser that saved the photo';
CREATE INDEX quota_reservations_device ON app.quota_reservations (device_id, period_start) WHERE device_id IS NOT NULL;

-- Accounts that anyone can create, on the plan that everyone starts with, share one allowance in each
-- browser. Otherwise, signing in with another account would give a new one.
CREATE FUNCTION app.shares_allowance(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.users u
    JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
    JOIN app.plans p ON p.id = s.plan_id
    WHERE u.id = p_user_id AND NOT u.is_managed AND p.is_default
  )
$$;

-- Photos of this month that other accounts took from the allowance shared in this browser.
CREATE FUNCTION app.used_by_others(p_user_id uuid, p_device_id uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(sum(CASE q.status WHEN 'open' THEN q.requested ELSE q.consumed END), 0)::integer
  FROM app.quota_reservations q
  WHERE q.device_id = p_device_id AND q.period_start = app.current_period() AND q.user_id <> p_user_id
    AND app.shares_allowance(p_user_id)
$$;

-- Records an account that an administrator has just created in Supabase.
-- Outcomes: ok, plan_not_available (nothing is changed).
CREATE FUNCTION app.add_managed_user(p_id uuid, p_email text, p_plan_id text) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.plans WHERE id = p_plan_id AND is_active) THEN RETURN 'plan_not_available'; END IF;
  PERFORM app.ensure_user(p_id, p_email);
  UPDATE app.users SET is_managed = true WHERE id = p_id;
  RETURN app.set_plan(p_id, p_plan_id, 'admin');
END $$;

DROP FUNCTION app.begin_save(uuid, uuid, bytea, uuid, text, bigint, bigint, text);
DROP FUNCTION app.reserve_quota(uuid, uuid, uuid, integer, interval);

-- As before, and limits what all accounts in one browser use together.
CREATE FUNCTION app.reserve_quota(
  p_user_id uuid, p_batch_id uuid, p_upload_key uuid, p_count integer, p_ttl interval DEFAULT '30 minutes',
  p_device_id uuid DEFAULT NULL,
  OUT outcome text, OUT reservation_id uuid
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan app.plans;
  v_period date := app.current_period();
  v_status text;
  v_in_batch integer;
  v_in_period integer;
  v_device uuid;
BEGIN
  IF p_count < 1 THEN RAISE EXCEPTION 'photo count must be positive'; END IF;

  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  PERFORM app.release_expired_quota(p_user_id);

  PERFORM 1 FROM app.upload_batches
    WHERE id = p_batch_id AND user_id = p_user_id AND status = 'open' AND expires_at > now();
  IF NOT FOUND THEN outcome := 'batch_closed'; RETURN; END IF;

  SELECT q.id, q.status INTO reservation_id, v_status FROM app.quota_reservations q
    WHERE q.batch_id = p_batch_id AND q.upload_key = p_upload_key;
  IF v_status = 'open' THEN outcome := 'in_progress'; RETURN; END IF;
  IF v_status = 'settled' THEN outcome := 'already_done'; RETURN; END IF;
  reservation_id := NULL;

  SELECT p.* INTO STRICT v_plan FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL;

  SELECT coalesce(sum(CASE q.status WHEN 'open' THEN q.requested ELSE q.consumed END), 0) INTO v_in_batch
    FROM app.quota_reservations q WHERE q.batch_id = p_batch_id;
  IF v_in_batch + p_count > v_plan.max_images_per_batch THEN outcome := 'batch_limit'; RETURN; END IF;

  INSERT INTO app.usage_records (user_id, period_start) VALUES (p_user_id, v_period) ON CONFLICT DO NOTHING;
  SELECT u.used + u.reserved INTO v_in_period FROM app.usage_records u
    WHERE u.user_id = p_user_id AND u.period_start = v_period;
  IF v_in_period + p_count > v_plan.max_images_per_period THEN outcome := 'period_limit'; RETURN; END IF;

  IF p_device_id IS NOT NULL AND app.shares_allowance(p_user_id) THEN
    v_device := p_device_id;
    -- Accounts in the same browser take turns. Always after the user's row, so they cannot block each other.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_device::text, 0));
    IF v_in_period + app.used_by_others(p_user_id, v_device) + p_count > v_plan.max_images_per_period THEN
      outcome := 'period_limit'; RETURN;
    END IF;
  END IF;

  UPDATE app.usage_records u SET reserved = u.reserved + p_count
    WHERE u.user_id = p_user_id AND u.period_start = v_period;
  -- A released reservation is reused when the same upload is tried again.
  INSERT INTO app.quota_reservations AS q (user_id, batch_id, upload_key, period_start, requested, expires_at, device_id)
    VALUES (p_user_id, p_batch_id, p_upload_key, v_period, p_count, now() + p_ttl, v_device)
    ON CONFLICT (batch_id, upload_key) DO UPDATE
      SET period_start = excluded.period_start, requested = excluded.requested, status = 'open',
          expires_at = excluded.expires_at, device_id = excluded.device_id
    RETURNING q.id INTO reservation_id;
  outcome := 'ok';
END $$;

-- As before, and passes on the browser's ID.
CREATE FUNCTION app.begin_save(
  p_user_id uuid, p_batch_id uuid, p_sha256 bytea, p_preset_id uuid, p_format text, p_bytes bigint, p_crc32 bigint,
  p_storage_key text,
  p_device_id uuid DEFAULT NULL, OUT outcome text, OUT object_id uuid, OUT width integer, OUT height integer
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

  SELECT * INTO v_quota FROM app.reserve_quota(p_user_id, p_batch_id, app.photo_key(p_sha256), 1, c_time_allowed, p_device_id);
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

-- Down Migration
DROP FUNCTION app.begin_save(uuid, uuid, bytea, uuid, text, bigint, bigint, text, uuid);
DROP FUNCTION app.reserve_quota(uuid, uuid, uuid, integer, interval, uuid);
DROP FUNCTION app.add_managed_user(uuid, text, text);
DROP FUNCTION app.used_by_others(uuid, uuid);
DROP FUNCTION app.shares_allowance(uuid);
ALTER TABLE app.quota_reservations DROP COLUMN device_id;
ALTER TABLE app.users DROP COLUMN is_managed;

CREATE FUNCTION app.reserve_quota(
  p_user_id uuid, p_batch_id uuid, p_upload_key uuid, p_count integer, p_ttl interval DEFAULT '30 minutes',
  OUT outcome text, OUT reservation_id uuid
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan app.plans;
  v_period date := app.current_period();
  v_status text;
  v_in_batch integer;
  v_in_period integer;
BEGIN
  IF p_count < 1 THEN RAISE EXCEPTION 'photo count must be positive'; END IF;

  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  PERFORM app.release_expired_quota(p_user_id);

  PERFORM 1 FROM app.upload_batches
    WHERE id = p_batch_id AND user_id = p_user_id AND status = 'open' AND expires_at > now();
  IF NOT FOUND THEN outcome := 'batch_closed'; RETURN; END IF;

  SELECT q.id, q.status INTO reservation_id, v_status FROM app.quota_reservations q
    WHERE q.batch_id = p_batch_id AND q.upload_key = p_upload_key;
  IF v_status = 'open' THEN outcome := 'in_progress'; RETURN; END IF;
  IF v_status = 'settled' THEN outcome := 'already_done'; RETURN; END IF;
  reservation_id := NULL;

  SELECT p.* INTO STRICT v_plan FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL;

  SELECT coalesce(sum(CASE q.status WHEN 'open' THEN q.requested ELSE q.consumed END), 0) INTO v_in_batch
    FROM app.quota_reservations q WHERE q.batch_id = p_batch_id;
  IF v_in_batch + p_count > v_plan.max_images_per_batch THEN outcome := 'batch_limit'; RETURN; END IF;

  INSERT INTO app.usage_records (user_id, period_start) VALUES (p_user_id, v_period) ON CONFLICT DO NOTHING;
  SELECT u.used + u.reserved INTO v_in_period FROM app.usage_records u
    WHERE u.user_id = p_user_id AND u.period_start = v_period;
  IF v_in_period + p_count > v_plan.max_images_per_period THEN outcome := 'period_limit'; RETURN; END IF;

  UPDATE app.usage_records u SET reserved = u.reserved + p_count
    WHERE u.user_id = p_user_id AND u.period_start = v_period;
  -- A released reservation is reused when the same upload is tried again.
  INSERT INTO app.quota_reservations AS q (user_id, batch_id, upload_key, period_start, requested, expires_at)
    VALUES (p_user_id, p_batch_id, p_upload_key, v_period, p_count, now() + p_ttl)
    ON CONFLICT (batch_id, upload_key) DO UPDATE
      SET period_start = excluded.period_start, requested = excluded.requested, status = 'open',
          expires_at = excluded.expires_at
    RETURNING q.id INTO reservation_id;
  outcome := 'ok';
END $$;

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
      (user_id, batch_id, storage_key, byte_size, format, width_px, height_px, dpi, crc32, delete_after)
    VALUES (p_user_id, p_batch_id, p_storage_key, p_bytes, p_format, width, height, v_dpi, p_crc32,
            now() + c_time_allowed)
    RETURNING id INTO object_id;
  outcome := 'ok';
END $$;
