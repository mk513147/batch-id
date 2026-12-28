-- Up Migration

ALTER TABLE app.subscriptions
  DROP CONSTRAINT subscriptions_source_check,
  ADD CONSTRAINT subscriptions_source_check CHECK (source IN ('default', 'user', 'admin', 'expired'));
COMMENT ON COLUMN app.users.paid_until IS
  'Last day (UTC) the user has paid for, as recorded by an administrator. The plan ends after it. Null: it has no end';
CREATE INDEX users_paid_until ON app.users (paid_until) WHERE paid_until IS NOT NULL;

-- As before, but a paid plan given again after the paid time has passed starts without an end. Otherwise the old
-- date would end it at once.
CREATE OR REPLACE FUNCTION app.set_plan(p_user_id uuid, p_plan_id text, p_source text) RETURNS text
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
  UPDATE app.users SET paid_until = NULL
    WHERE id = p_user_id AND paid_until < (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (SELECT 1 FROM app.plans WHERE id = p_plan_id AND NOT is_default);
  RETURN 'ok';
END $$;

-- Users whose paid time has passed and who still have the plan.
CREATE FUNCTION app.users_past_paid_time() RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT u.id FROM app.users u
    JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
    JOIN app.plans p ON p.id = s.plan_id
  WHERE u.paid_until < (now() AT TIME ZONE 'UTC')::date AND u.deleted_at IS NULL AND NOT p.is_default
$$;

-- Moves a user to the default plan if the paid time has passed. Returns whether it did. Checked again once the user
-- is locked, because a payment may just have been recorded.
CREATE FUNCTION app.end_paid_plan(p_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.users WHERE id = p_user_id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT 1 FROM app.users_past_paid_time() id WHERE id = p_user_id) THEN RETURN false; END IF;
  RETURN app.set_plan(p_user_id, (SELECT id FROM app.plans WHERE is_default), 'expired') = 'ok';
END $$;

-- Down Migration
DROP FUNCTION app.end_paid_plan(uuid);
DROP FUNCTION app.users_past_paid_time();
CREATE OR REPLACE FUNCTION app.set_plan(p_user_id uuid, p_plan_id text, p_source text) RETURNS text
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
DROP INDEX app.users_paid_until;
UPDATE app.subscriptions SET source = 'admin' WHERE source = 'expired';
ALTER TABLE app.subscriptions
  DROP CONSTRAINT subscriptions_source_check,
  ADD CONSTRAINT subscriptions_source_check CHECK (source IN ('default', 'user', 'admin'));
