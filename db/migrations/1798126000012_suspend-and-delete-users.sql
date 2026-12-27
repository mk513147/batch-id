-- Up Migration

ALTER TABLE app.users ADD COLUMN suspended_at timestamptz, ADD COLUMN deleted_at timestamptz;
COMMENT ON COLUMN app.users.deleted_at IS 'The email is erased at once. The row stays for a day, so that a session still open cannot create the account again';
CREATE INDEX users_deleted ON app.users (deleted_at) WHERE deleted_at IS NOT NULL;

-- As before, and returns active, suspended or deleted. Only active users may do anything.
DROP FUNCTION app.ensure_user(uuid, text);
CREATE FUNCTION app.ensure_user(p_id uuid, p_email text) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_blocked text;
BEGIN
  SELECT CASE WHEN deleted_at IS NOT NULL THEN 'deleted' WHEN suspended_at IS NOT NULL THEN 'suspended' END
    INTO v_blocked FROM app.users WHERE id = p_id;
  IF v_blocked IS NOT NULL THEN RETURN v_blocked; END IF;

  IF EXISTS (
    SELECT 1 FROM app.users u JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
    WHERE u.id = p_id AND u.email = p_email
  ) THEN
    RETURN 'active';
  END IF;
  INSERT INTO app.users (id, email) VALUES (p_id, p_email)
    ON CONFLICT (id) DO UPDATE SET email = excluded.email;
  INSERT INTO app.subscriptions (user_id, plan_id, source)
    SELECT p_id, id, 'default' FROM app.plans WHERE is_default
    ON CONFLICT (user_id) WHERE ended_at IS NULL DO NOTHING;
  RETURN 'active';
END $$;

-- Erases the email and starts deleting all photos. Outcomes: ok, user_not_found, is_admin.
CREATE FUNCTION app.delete_user(p_user_id uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_is_admin boolean;
BEGIN
  SELECT is_admin INTO v_is_admin FROM app.users WHERE id = p_user_id AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'user_not_found'; END IF;
  IF v_is_admin THEN RETURN 'is_admin'; END IF;
  UPDATE app.users SET deleted_at = now(), email = '' WHERE id = p_user_id;
  PERFORM app.close_batch(id) FROM app.upload_batches WHERE user_id = p_user_id AND status = 'open';
  RETURN 'ok';
END $$;

-- Removes everything about users deleted a day ago, once all their files are gone.
CREATE FUNCTION app.finish_deleted_users() RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_count integer := 0;
BEGIN
  FOR v_id IN
    SELECT id FROM app.users u
    WHERE deleted_at < now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM app.upload_batches b WHERE b.user_id = u.id AND b.status <> 'deleted')
    FOR UPDATE SKIP LOCKED
  LOOP
    DELETE FROM app.quota_reservations WHERE user_id = v_id;
    DELETE FROM app.upload_batches WHERE user_id = v_id;
    DELETE FROM app.usage_records WHERE user_id = v_id;
    DELETE FROM app.crop_presets WHERE user_id = v_id;
    DELETE FROM app.subscriptions WHERE user_id = v_id;
    DELETE FROM app.users WHERE id = v_id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- Down Migration
DROP FUNCTION app.finish_deleted_users();
DROP FUNCTION app.delete_user(uuid);
DROP FUNCTION app.ensure_user(uuid, text);
ALTER TABLE app.users DROP COLUMN suspended_at, DROP COLUMN deleted_at;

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
