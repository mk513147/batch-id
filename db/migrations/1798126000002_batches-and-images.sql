-- Up Migration
CREATE TABLE app.crop_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL for presets available to everyone.
  user_id uuid REFERENCES app.users (id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  width_px integer NOT NULL CHECK (width_px BETWEEN 50 AND 6000),
  height_px integer NOT NULL CHECK (height_px BETWEEN 50 AND 6000),
  dpi integer NOT NULL CHECK (dpi BETWEEN 72 AND 1200),
  -- Fractions of the output height: distance from the top to the eyes, and chin to crown.
  eye_line numeric(4, 3) NOT NULL CHECK (eye_line > 0 AND eye_line < 1),
  head_height numeric(4, 3) NOT NULL CHECK (head_height > 0 AND head_height <= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crop_presets_user ON app.crop_presets (user_id);

CREATE TABLE app.upload_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.users (id),
  -- Chosen by the client, so retrying a lost request returns the same batch.
  request_key uuid NOT NULL,
  crop_preset_id uuid REFERENCES app.crop_presets (id) ON DELETE SET NULL,
  -- Lifecycle only. Processing progress is derived from the images, so the two cannot disagree.
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'deleting', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  deleted_at timestamptz,
  CHECK ((status = 'deleted') = (deleted_at IS NOT NULL)),
  UNIQUE (user_id, request_key),
  -- Target for composite foreign keys, which stop a row from pointing at another user's batch.
  UNIQUE (id, user_id)
);
CREATE INDEX upload_batches_history ON app.upload_batches (user_id, created_at DESC);
CREATE INDEX upload_batches_expiry ON app.upload_batches (expires_at) WHERE status <> 'deleted';

CREATE TABLE app.images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  user_id uuid NOT NULL,
  original_name text NOT NULL CHECK (char_length(original_name) <= 255),
  format text NOT NULL CHECK (format IN ('jpeg', 'png', 'webp')),
  content_sha256 bytea NOT NULL CHECK (octet_length(content_sha256) = 32),
  -- After applying EXIF orientation. Unknown until the image is analysed.
  width_px integer CHECK (width_px > 0),
  height_px integer CHECK (height_px > 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'ready', 'needs_review', 'failed', 'skipped')),
  quality_flags text[] NOT NULL DEFAULT '{}' CHECK (quality_flags <@ ARRAY[
    'no_face', 'multiple_faces', 'low_confidence', 'blurry', 'low_resolution', 'excessive_tilt']),
  -- Face box and eye points only. Cleared with the batch.
  detection jsonb,
  crop jsonb,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (batch_id, user_id) REFERENCES app.upload_batches (id, user_id),
  -- The same photo is accepted once per batch.
  UNIQUE (batch_id, content_sha256),
  UNIQUE (id, batch_id)
);

CREATE TABLE app.stored_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  image_id uuid,
  kind text NOT NULL CHECK (kind IN ('archive', 'original', 'preview', 'output')),
  storage_key text NOT NULL UNIQUE,
  byte_size bigint NOT NULL CHECK (byte_size >= 0),
  format text CHECK (format IN ('jpeg', 'png', 'webp', 'zip')),
  width_px integer CHECK (width_px > 0),
  height_px integer CHECK (height_px > 0),
  dpi integer CHECK (dpi > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set only after storage confirms the deletion.
  deleted_at timestamptz,
  delete_attempts integer NOT NULL DEFAULT 0,
  delete_after timestamptz,
  FOREIGN KEY (batch_id, user_id) REFERENCES app.upload_batches (id, user_id),
  FOREIGN KEY (image_id, batch_id) REFERENCES app.images (id, batch_id)
);
CREATE INDEX stored_objects_batch ON app.stored_objects (batch_id);
CREATE INDEX stored_objects_image ON app.stored_objects (image_id);
CREATE INDEX stored_objects_cleanup ON app.stored_objects (delete_after)
  WHERE deleted_at IS NULL AND delete_after IS NOT NULL;

CREATE TABLE app.processing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES app.upload_batches (id),
  image_id uuid,
  kind text NOT NULL CHECK (kind IN ('extract_archive', 'analyse', 'render')),
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  run_after timestamptz NOT NULL DEFAULT now(),
  -- A running job whose lease has expired belongs to a crashed worker and may be claimed again.
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK ((status = 'running') = (lease_expires_at IS NOT NULL)),
  CHECK (kind = 'extract_archive' OR image_id IS NOT NULL),
  FOREIGN KEY (image_id, batch_id) REFERENCES app.images (id, batch_id)
);
CREATE INDEX processing_jobs_queue ON app.processing_jobs (run_after) WHERE status = 'queued';
CREATE INDEX processing_jobs_leases ON app.processing_jobs (lease_expires_at) WHERE status = 'running';
CREATE INDEX processing_jobs_batch ON app.processing_jobs (batch_id);
CREATE UNIQUE INDEX processing_jobs_no_duplicates ON app.processing_jobs (image_id, kind)
  WHERE status IN ('queued', 'running');

-- Down Migration
DROP TABLE app.processing_jobs, app.stored_objects, app.images, app.upload_batches, app.crop_presets;
