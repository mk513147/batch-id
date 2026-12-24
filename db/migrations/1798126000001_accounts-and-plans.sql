-- Up Migration
CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE app.plans (
  id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9_]*$'),
  name text NOT NULL,
  max_images_per_batch integer NOT NULL CHECK (max_images_per_batch > 0),
  max_images_per_period integer NOT NULL CHECK (max_images_per_period >= max_images_per_batch),
  max_file_bytes bigint NOT NULL CHECK (max_file_bytes > 0),
  max_upload_bytes bigint NOT NULL CHECK (max_upload_bytes >= max_file_bytes),
  max_unzipped_bytes bigint NOT NULL CHECK (max_unzipped_bytes >= max_file_bytes),
  retention_days integer NOT NULL CHECK (retention_days BETWEEN 1 AND 365),
  output_formats text[] NOT NULL
    CHECK (cardinality(output_formats) > 0 AND output_formats <@ ARRAY['jpeg', 'png']),
  is_active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  -- Users may choose this plan themselves. Other plans are assigned by an administrator.
  is_self_service boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0
);
COMMENT ON COLUMN app.plans.max_upload_bytes IS 'Total uploaded bytes per batch';
CREATE UNIQUE INDEX plans_one_default ON app.plans (is_default) WHERE is_default;

-- Starting values. Change them with an UPDATE; no code depends on them.
INSERT INTO app.plans
  (id, name, max_images_per_batch, max_images_per_period, max_file_bytes, max_upload_bytes,
   max_unzipped_bytes, retention_days, output_formats, is_default, is_self_service, sort_order)
VALUES
  ('free', 'Free', 5, 50, 10000000, 50000000, 100000000, 1, '{jpeg}', true, true, 1),
  ('basic', 'Basic', 50, 500, 15000000, 300000000, 500000000, 7, '{jpeg,png}', false, false, 2),
  ('pro', 'Pro', 200, 5000, 25000000, 1000000000, 2000000000, 30, '{jpeg,png}', false, false, 3);

CREATE TABLE app.users (
  -- The Supabase Auth user ID. No foreign key, so the schema works on any PostgreSQL server.
  id uuid PRIMARY KEY,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Not unique: an address can return with a new ID after its account was deleted in Supabase.
CREATE INDEX users_email ON app.users (lower(email));

CREATE TABLE app.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.users (id),
  plan_id text NOT NULL REFERENCES app.plans (id),
  source text NOT NULL CHECK (source IN ('default', 'user', 'admin')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz CHECK (ended_at >= started_at)
);
CREATE UNIQUE INDEX subscriptions_one_active ON app.subscriptions (user_id) WHERE ended_at IS NULL;
CREATE INDEX subscriptions_user ON app.subscriptions (user_id, started_at DESC);

-- Creates the account on first sign-in and keeps the email current. Safe to call on every request.
CREATE FUNCTION app.ensure_user(p_id uuid, p_email text) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.users u JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
    WHERE u.id = p_id AND u.email = p_email
  ) THEN
    RETURN;
  END IF;
  INSERT INTO app.users (id, email) VALUES (p_id, p_email)
    ON CONFLICT (id) DO UPDATE SET email = excluded.email;
  INSERT INTO app.subscriptions (user_id, plan_id, source)
    SELECT p_id, id, 'default' FROM app.plans WHERE is_default
    ON CONFLICT (user_id) WHERE ended_at IS NULL DO NOTHING;
END $$;

-- The only way to change plans. Payment integration would call this with a new source.
CREATE FUNCTION app.set_plan(p_user_id uuid, p_plan_id text, p_source text) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'user_not_found'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM app.plans WHERE id = p_plan_id AND is_active AND (p_source <> 'user' OR is_self_service)
  ) THEN
    RETURN 'plan_not_available';
  END IF;

  IF EXISTS (
    SELECT 1 FROM app.subscriptions WHERE user_id = p_user_id AND ended_at IS NULL AND plan_id = p_plan_id
  ) THEN
    RETURN 'ok';
  END IF;

  UPDATE app.subscriptions SET ended_at = now() WHERE user_id = p_user_id AND ended_at IS NULL;
  INSERT INTO app.subscriptions (user_id, plan_id, source) VALUES (p_user_id, p_plan_id, p_source);
  RETURN 'ok';
END $$;

-- Down Migration
DROP FUNCTION app.set_plan(uuid, text, text);
DROP FUNCTION app.ensure_user(uuid, text);
DROP TABLE app.subscriptions, app.users, app.plans;
