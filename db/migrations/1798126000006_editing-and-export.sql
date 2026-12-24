-- Up Migration

-- The crop proposed by the image worker. images.crop is the current one, which the user can change.
ALTER TABLE app.images ADD COLUMN auto_crop jsonb;
UPDATE app.images SET auto_crop = crop WHERE crop IS NOT NULL;
CREATE INDEX processing_jobs_image ON app.processing_jobs (image_id, kind);

-- Removed presets stay in the table, because batches still use them.
ALTER TABLE app.crop_presets ADD COLUMN removed_at timestamptz;

-- Every change to a batch starts here. Locks the user's row and refuses other users' or closed batches.
-- Outcomes: ok, not_found, batch_closed.
CREATE FUNCTION app.open_for_editing(p_user_id uuid, p_batch_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_batch app.upload_batches;
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  SELECT * INTO v_batch FROM app.upload_batches WHERE id = p_batch_id AND user_id = p_user_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_batch.status <> 'submitted' OR v_batch.expires_at <= now() THEN RETURN 'batch_closed'; END IF;
  RETURN 'ok';
END $$;

-- Final photos always match the current crop: changing it removes them. Deleting the job also stops a
-- worker that is rendering the old crop from saving its result.
CREATE FUNCTION app.discard_output(p_image_id uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM app.processing_jobs WHERE image_id = p_image_id AND kind = 'render';
  UPDATE app.stored_objects SET delete_after = now()
    WHERE image_id = p_image_id AND kind = 'output' AND deleted_at IS NULL AND delete_after IS NULL;
$$;

-- p_crops: [{"id": ..., "crop": {...}}]. Photos being processed, skipped or failed are left alone.
-- p_reviewed: a person has checked these photos, so they no longer need review.
CREATE FUNCTION app.save_crops(p_user_id uuid, p_batch_id uuid, p_crops jsonb, p_reviewed boolean, OUT outcome text, OUT saved integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_item record;
BEGIN
  saved := 0;
  outcome := app.open_for_editing(p_user_id, p_batch_id);
  IF outcome <> 'ok' THEN RETURN; END IF;
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_crops) AS c (id uuid, crop jsonb) LOOP
    UPDATE app.images SET crop = v_item.crop, status = CASE WHEN p_reviewed THEN 'ready' ELSE status END
      WHERE id = v_item.id AND batch_id = p_batch_id AND status IN ('ready', 'needs_review');
    CONTINUE WHEN NOT FOUND;
    PERFORM app.discard_output(v_item.id);
    saved := saved + 1;
  END LOOP;
END $$;

-- Returns to the automatic crop. Outcomes: those of open_for_editing, or busy.
CREATE FUNCTION app.reset_crop(p_user_id uuid, p_batch_id uuid, p_image_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_outcome text := app.open_for_editing(p_user_id, p_batch_id);
BEGIN
  IF v_outcome <> 'ok' THEN RETURN v_outcome; END IF;
  UPDATE app.images SET crop = auto_crop,
      status = CASE WHEN quality_flags = '{}' THEN 'ready' ELSE 'needs_review' END
    WHERE id = p_image_id AND batch_id = p_batch_id AND status IN ('ready', 'needs_review');
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  PERFORM app.discard_output(p_image_id);
  RETURN 'ok';
END $$;

-- Leaves a photo out of the final photos, or brings it back. Outcomes: as reset_crop.
CREATE FUNCTION app.skip_photo(p_user_id uuid, p_batch_id uuid, p_image_id uuid, p_skip boolean) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_outcome text := app.open_for_editing(p_user_id, p_batch_id);
BEGIN
  IF v_outcome <> 'ok' THEN RETURN v_outcome; END IF;
  UPDATE app.images SET status = CASE
      WHEN p_skip THEN 'skipped'
      WHEN status <> 'skipped' THEN status
      WHEN quality_flags = '{}' THEN 'ready'
      ELSE 'needs_review' END
    WHERE id = p_image_id AND batch_id = p_batch_id AND status IN ('ready', 'needs_review', 'skipped');
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  IF p_skip THEN PERFORM app.discard_output(p_image_id); END IF;
  RETURN 'ok';
END $$;

-- Looks for the face again, inside the given area only. Outcomes: as reset_crop.
CREATE FUNCTION app.realign_photo(p_user_id uuid, p_batch_id uuid, p_image_id uuid, p_area jsonb) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_outcome text := app.open_for_editing(p_user_id, p_batch_id);
BEGIN
  IF v_outcome <> 'ok' THEN RETURN v_outcome; END IF;
  UPDATE app.images SET status = 'processing'
    WHERE id = p_image_id AND batch_id = p_batch_id AND status IN ('ready', 'needs_review');
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  PERFORM app.discard_output(p_image_id);
  INSERT INTO app.processing_jobs (batch_id, image_id, kind, payload)
    VALUES (p_batch_id, p_image_id, 'analyse', jsonb_build_object('area', p_area));
  RETURN 'ok';
END $$;

-- Gives the batch another photo size and calculates every crop again, replacing edits.
-- Outcomes: those of open_for_editing, unknown_preset or busy.
CREATE FUNCTION app.change_size(p_user_id uuid, p_batch_id uuid, p_preset_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_outcome text := app.open_for_editing(p_user_id, p_batch_id);
BEGIN
  IF v_outcome <> 'ok' THEN RETURN v_outcome; END IF;
  IF EXISTS (SELECT 1 FROM app.upload_batches WHERE id = p_batch_id AND crop_preset_id = p_preset_id) THEN
    RETURN 'ok';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.crop_presets
    WHERE id = p_preset_id AND removed_at IS NULL AND (user_id IS NULL OR user_id = p_user_id)
  ) THEN
    RETURN 'unknown_preset';
  END IF;
  IF EXISTS (SELECT 1 FROM app.images WHERE batch_id = p_batch_id AND status = 'processing') THEN RETURN 'busy'; END IF;

  UPDATE app.upload_batches SET crop_preset_id = p_preset_id WHERE id = p_batch_id;
  PERFORM app.discard_output(id) FROM app.images WHERE batch_id = p_batch_id;
  INSERT INTO app.processing_jobs (batch_id, image_id, kind, payload)
    SELECT p_batch_id, id, 'analyse', jsonb_build_object('skipped', status = 'skipped')
    FROM app.images WHERE batch_id = p_batch_id AND status <> 'failed';
  UPDATE app.images SET status = 'processing', crop = NULL, auto_crop = NULL
    WHERE batch_id = p_batch_id AND status <> 'failed';
  RETURN 'ok';
END $$;

-- Queues the final photos. A photo with fewer pixels than the output is left out unless p_enlarge.
-- Outcomes: those of open_for_editing, busy, format_not_allowed or empty.
CREATE FUNCTION app.export_batch(p_user_id uuid, p_batch_id uuid, p_format text, p_enlarge boolean) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_outcome text := app.open_for_editing(p_user_id, p_batch_id);
  v_image record;
  v_found boolean := false;
BEGIN
  IF v_outcome <> 'ok' THEN RETURN v_outcome; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
    WHERE s.user_id = p_user_id AND s.ended_at IS NULL AND p_format = ANY (p.output_formats)
  ) THEN
    RETURN 'format_not_allowed';
  END IF;
  IF EXISTS (SELECT 1 FROM app.images WHERE batch_id = p_batch_id AND status = 'processing') THEN RETURN 'busy'; END IF;

  FOR v_image IN
    SELECT i.id, EXISTS (
        SELECT 1 FROM app.stored_objects o
        WHERE o.image_id = i.id AND o.kind = 'output' AND o.format = p_format AND o.delete_after IS NULL
      ) OR EXISTS (
        SELECT 1 FROM app.processing_jobs j
        WHERE j.image_id = i.id AND j.kind = 'render' AND j.status IN ('queued', 'running') AND j.payload ->> 'format' = p_format
      ) AS done
    FROM app.images i
    JOIN app.upload_batches b ON b.id = i.batch_id
    JOIN app.crop_presets p ON p.id = b.crop_preset_id
    WHERE i.batch_id = p_batch_id AND i.status IN ('ready', 'needs_review')
      AND (p_enlarge OR round((i.crop ->> 'height')::numeric) >= p.height_px)
  LOOP
    v_found := true;
    CONTINUE WHEN v_image.done;
    PERFORM app.discard_output(v_image.id);
    INSERT INTO app.processing_jobs (batch_id, image_id, kind, payload)
      VALUES (p_batch_id, v_image.id, 'render', jsonb_build_object('format', p_format));
  END LOOP;
  RETURN CASE WHEN v_found THEN 'ok' ELSE 'empty' END;
END $$;

-- Down Migration
DROP FUNCTION app.export_batch(uuid, uuid, text, boolean);
DROP FUNCTION app.change_size(uuid, uuid, uuid);
DROP FUNCTION app.realign_photo(uuid, uuid, uuid, jsonb);
DROP FUNCTION app.skip_photo(uuid, uuid, uuid, boolean);
DROP FUNCTION app.reset_crop(uuid, uuid, uuid);
DROP FUNCTION app.save_crops(uuid, uuid, jsonb, boolean);
DROP FUNCTION app.discard_output(uuid);
DROP FUNCTION app.open_for_editing(uuid, uuid);
ALTER TABLE app.crop_presets DROP COLUMN removed_at;
DROP INDEX app.processing_jobs_image;
ALTER TABLE app.images DROP COLUMN auto_crop;
