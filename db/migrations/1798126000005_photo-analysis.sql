-- Up Migration

-- turned_away: the face looks too far to one side. tight_framing: too little room around the head.
-- Keep in step with photoFlagSchema in packages/contracts.
ALTER TABLE app.images DROP CONSTRAINT images_quality_flags_check;
ALTER TABLE app.images ADD CONSTRAINT images_quality_flags_check CHECK (quality_flags <@ ARRAY[
  'no_face', 'multiple_faces', 'low_confidence', 'blurry', 'low_resolution', 'excessive_tilt',
  'turned_away', 'tight_framing']);
CREATE INDEX images_batch ON app.images (batch_id, created_at);

-- Named by size only: which rules apply to a document is for the user to check.
INSERT INTO app.crop_presets (id, name, width_px, height_px, dpi, eye_line, head_height) VALUES
  ('00000000-0000-4000-8000-000000000001', '35 × 45 mm', 413, 531, 300, 0.46, 0.74),
  ('00000000-0000-4000-8000-000000000002', '2 × 2 in', 600, 600, 300, 0.42, 0.60),
  ('00000000-0000-4000-8000-000000000003', '25 × 35 mm', 295, 413, 300, 0.42, 0.60);

-- Closes a batch to uploads and queues its photos. Repeating the same request changes nothing.
-- Outcomes: ok, not_found, unknown_preset, batch_closed, still_extracting, empty.
CREATE FUNCTION app.submit_batch(p_user_id uuid, p_batch_id uuid, p_preset_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch app.upload_batches;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_batch.status = 'submitted' AND v_batch.crop_preset_id = p_preset_id THEN RETURN 'ok'; END IF;
  IF v_batch.status <> 'open' OR v_batch.expires_at <= now() THEN RETURN 'batch_closed'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.crop_presets WHERE id = p_preset_id AND (user_id IS NULL OR user_id = p_user_id)
  ) THEN
    RETURN 'unknown_preset';
  END IF;
  IF EXISTS (SELECT 1 FROM app.uploads WHERE batch_id = p_batch_id AND status = 'extracting') THEN
    RETURN 'still_extracting';
  END IF;

  UPDATE app.images SET status = 'processing' WHERE batch_id = p_batch_id;
  IF NOT FOUND THEN RETURN 'empty'; END IF;
  INSERT INTO app.processing_jobs (batch_id, image_id, kind)
    SELECT p_batch_id, id, 'analyse' FROM app.images WHERE batch_id = p_batch_id;
  UPDATE app.upload_batches SET status = 'submitted', crop_preset_id = p_preset_id WHERE id = p_batch_id;
  RETURN 'ok';
END $$;

-- Records that a photo cannot be processed and gives it back to the user's monthly allowance.
CREATE FUNCTION app.fail_image(p_image_id uuid, p_error_code text) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_image app.images;
BEGIN
  PERFORM 1 FROM app.users WHERE id = (SELECT user_id FROM app.images WHERE id = p_image_id) FOR NO KEY UPDATE;
  UPDATE app.images SET status = 'failed', error_code = p_error_code
    WHERE id = p_image_id AND status = 'processing' RETURNING * INTO v_image;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE app.usage_records SET used = used - 1
    WHERE user_id = v_image.user_id AND used > 0 AND period_start = (
      SELECT max(period_start) FROM app.usage_records
      WHERE user_id = v_image.user_id AND period_start <= v_image.created_at);
END $$;

-- Down Migration
DROP FUNCTION app.fail_image(uuid, text);
DROP FUNCTION app.submit_batch(uuid, uuid, uuid);
UPDATE app.upload_batches SET crop_preset_id = NULL WHERE crop_preset_id IN (
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003');
DELETE FROM app.crop_presets WHERE id IN (
  '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003');
DROP INDEX app.images_batch;
UPDATE app.images SET quality_flags = array_remove(array_remove(quality_flags, 'turned_away'), 'tight_framing');
ALTER TABLE app.images DROP CONSTRAINT images_quality_flags_check;
ALTER TABLE app.images ADD CONSTRAINT images_quality_flags_check CHECK (quality_flags <@ ARRAY[
  'no_face', 'multiple_faces', 'low_confidence', 'blurry', 'low_resolution', 'excessive_tilt']);
