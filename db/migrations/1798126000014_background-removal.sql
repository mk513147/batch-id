-- Up Migration

ALTER TABLE app.plans
  -- Photos per month whose background may be replaced. Null: all of them.
  ADD COLUMN max_backgrounds_per_period integer DEFAULT 0 CHECK (max_backgrounds_per_period >= 0),
  -- Other backgrounds than white, and the more careful cutout.
  ADD COLUMN full_backgrounds boolean NOT NULL DEFAULT false;
UPDATE app.plans SET max_backgrounds_per_period = 10 WHERE id = 'free';
UPDATE app.plans SET max_backgrounds_per_period = NULL, full_backgrounds = true WHERE id IN ('basic', 'pro');

ALTER TABLE app.images
  -- For example {"colour": "#ffffff", "improved": false}. Null: the original background.
  ADD COLUMN background jsonb,
  DROP CONSTRAINT images_quality_flags_check,
  ADD CONSTRAINT images_quality_flags_check CHECK (quality_flags <@ ARRAY[
    'no_face', 'multiple_faces', 'low_confidence', 'blurry', 'low_resolution', 'excessive_tilt', 'turned_away',
    'tight_framing', 'unclear_background']);

ALTER TABLE app.quota_reservations ADD COLUMN background_period date;
COMMENT ON COLUMN app.quota_reservations.background_period IS
  'Month in which this photo was first saved with a new background. Saving it again is free';
CREATE INDEX quota_reservations_background ON app.quota_reservations (user_id, background_period)
  WHERE background_period IS NOT NULL;

-- Photos of this month with a new background, with those of other accounts that share the allowance in this browser.
CREATE FUNCTION app.backgrounds_used(p_user_id uuid, p_device_id uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT count(*)::integer FROM app.quota_reservations q
  WHERE q.background_period = app.current_period() AND q.status <> 'released'
    AND (q.user_id = p_user_id OR (q.device_id = p_device_id AND app.shares_allowance(p_user_id)))
$$;

-- Outcomes: ok, background_not_allowed or background_limit. The user's row must be locked.
CREATE FUNCTION app.check_background(
  p_user_id uuid, p_batch_id uuid, p_sha256 bytea, p_background jsonb, p_device_id uuid
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan app.plans;
BEGIN
  IF p_background IS NULL THEN RETURN 'ok'; END IF;
  SELECT p.* INTO STRICT v_plan FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL;
  IF NOT v_plan.full_backgrounds
    AND (p_background ->> 'colour' <> '#ffffff' OR (p_background ->> 'improved')::boolean) THEN
    RETURN 'background_not_allowed';
  END IF;
  IF v_plan.max_backgrounds_per_period IS NULL OR EXISTS (
    SELECT 1 FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = app.photo_key(p_sha256) AND background_period IS NOT NULL
  ) THEN
    RETURN 'ok';
  END IF;
  -- As in reserve_quota: accounts in the same browser take turns.
  IF p_device_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(p_device_id::text, 0)); END IF;
  IF app.backgrounds_used(p_user_id, p_device_id) >= v_plan.max_backgrounds_per_period THEN RETURN 'background_limit'; END IF;
  RETURN 'ok';
END $$;

-- begin_save for a photo that may have a new background. Also has the outcomes of check_background.
CREATE FUNCTION app.begin_photo(
  p_user_id uuid, p_batch_id uuid, p_sha256 bytea, p_preset_id uuid, p_format text, p_bytes bigint, p_crc32 bigint,
  p_storage_key text, p_device_id uuid, p_background jsonb,
  OUT outcome text, OUT object_id uuid, OUT width integer, OUT height integer
) LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  outcome := app.check_background(p_user_id, p_batch_id, p_sha256, p_background, p_device_id);
  IF outcome <> 'ok' THEN RETURN; END IF;
  SELECT s.outcome, s.object_id, s.width, s.height INTO outcome, object_id, width, height
    FROM app.begin_save(p_user_id, p_batch_id, p_sha256, p_preset_id, p_format, p_bytes, p_crc32, p_storage_key, p_device_id) s;
END $$;

-- finish_save for a photo that may have a new background, which is counted the first time. It is checked again,
-- because several photos can arrive at once. After any outcome but ok, call cancel_save.
CREATE FUNCTION app.finish_photo(
  p_batch_id uuid, p_sha256 bytea, p_object_id uuid, p_preset_id uuid, p_name text, p_width integer, p_height integer,
  p_crop jsonb, p_flags text[], p_background jsonb, OUT outcome text, OUT image_id uuid
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_user_id uuid := (SELECT user_id FROM app.upload_batches WHERE id = p_batch_id);
  v_device_id uuid;
BEGIN
  PERFORM 1 FROM app.users WHERE id = v_user_id FOR NO KEY UPDATE;
  SELECT device_id INTO v_device_id FROM app.quota_reservations
    WHERE batch_id = p_batch_id AND upload_key = app.photo_key(p_sha256);
  outcome := app.check_background(v_user_id, p_batch_id, p_sha256, p_background, v_device_id);
  IF outcome <> 'ok' THEN RETURN; END IF;
  SELECT s.outcome, s.image_id INTO outcome, image_id
    FROM app.finish_save(p_batch_id, p_sha256, p_object_id, p_preset_id, p_name, p_width, p_height, p_crop, p_flags) s;
  IF outcome <> 'ok' THEN RETURN; END IF;
  UPDATE app.images SET background = p_background WHERE id = finish_photo.image_id;
  IF p_background IS NOT NULL THEN
    UPDATE app.quota_reservations SET background_period = app.current_period()
      WHERE batch_id = p_batch_id AND upload_key = app.photo_key(p_sha256) AND background_period IS NULL;
  END IF;
END $$;

-- Down Migration
DROP FUNCTION app.finish_photo(uuid, bytea, uuid, uuid, text, integer, integer, jsonb, text[], jsonb);
DROP FUNCTION app.begin_photo(uuid, uuid, bytea, uuid, text, bigint, bigint, text, uuid, jsonb);
DROP FUNCTION app.check_background(uuid, uuid, bytea, jsonb, uuid);
DROP FUNCTION app.backgrounds_used(uuid, uuid);
ALTER TABLE app.quota_reservations DROP COLUMN background_period;
UPDATE app.images SET quality_flags = array_remove(quality_flags, 'unclear_background');
ALTER TABLE app.images
  DROP COLUMN background,
  DROP CONSTRAINT images_quality_flags_check,
  ADD CONSTRAINT images_quality_flags_check CHECK (quality_flags <@ ARRAY[
    'no_face', 'multiple_faces', 'low_confidence', 'blurry', 'low_resolution', 'excessive_tilt', 'turned_away',
    'tight_framing']);
ALTER TABLE app.plans DROP COLUMN max_backgrounds_per_period, DROP COLUMN full_backgrounds;
