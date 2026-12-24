-- Up Migration

-- Quota periods are calendar months in UTC.
CREATE FUNCTION app.current_period() RETURNS date
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT date_trunc('month', now() AT TIME ZONE 'UTC')::date
$$;

-- Usage does not depend on the plan, so changing plans never resets it.
CREATE TABLE app.usage_records (
  user_id uuid NOT NULL REFERENCES app.users (id),
  period_start date NOT NULL CHECK (extract(day FROM period_start) = 1),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  PRIMARY KEY (user_id, period_start)
);

CREATE TABLE app.quota_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  -- Identifies one upload, so a retry cannot be charged twice.
  upload_key uuid NOT NULL,
  period_start date NOT NULL,
  requested integer NOT NULL CHECK (requested > 0),
  consumed integer NOT NULL DEFAULT 0 CHECK (consumed BETWEEN 0 AND requested),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'released')),
  expires_at timestamptz NOT NULL,
  CHECK ((status = 'settled') = (consumed > 0)),
  UNIQUE (batch_id, upload_key),
  FOREIGN KEY (batch_id, user_id) REFERENCES app.upload_batches (id, user_id),
  FOREIGN KEY (user_id, period_start) REFERENCES app.usage_records (user_id, period_start)
);
CREATE INDEX quota_reservations_expiry ON app.quota_reservations (expires_at) WHERE status = 'open';

-- Every quota change locks the user's row first, so concurrent uploads by one user take turns.

-- Charges the accepted photos and returns the rest. Call it in the transaction that records them.
-- Outcomes: ok, already_settled, released (the reservation expired, so the photos must be rejected).
CREATE FUNCTION app.settle_quota(p_reservation_id uuid, p_consumed integer) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r app.quota_reservations;
BEGIN
  PERFORM 1 FROM app.users
    WHERE id = (SELECT user_id FROM app.quota_reservations WHERE id = p_reservation_id)
    FOR NO KEY UPDATE;
  SELECT * INTO r FROM app.quota_reservations WHERE id = p_reservation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown quota reservation'; END IF;
  IF r.status = 'settled' THEN RETURN 'already_settled'; END IF;
  IF r.status = 'released' THEN RETURN 'released'; END IF;
  IF p_consumed NOT BETWEEN 0 AND r.requested THEN
    RAISE EXCEPTION 'consumed photos must be between 0 and %', r.requested;
  END IF;

  UPDATE app.usage_records SET reserved = reserved - r.requested, used = used + p_consumed
    WHERE user_id = r.user_id AND period_start = r.period_start;
  UPDATE app.quota_reservations
    SET consumed = p_consumed, status = CASE WHEN p_consumed > 0 THEN 'settled' ELSE 'released' END
    WHERE id = r.id;
  RETURN 'ok';
END $$;

-- Returns quota held by abandoned uploads, for one user or for everyone.
CREATE FUNCTION app.release_expired_quota(p_user_id uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_released integer := 0;
BEGIN
  FOR v_id IN
    SELECT id FROM app.quota_reservations
    WHERE status = 'open' AND expires_at <= now() AND (p_user_id IS NULL OR user_id = p_user_id)
    ORDER BY user_id
  LOOP
    IF app.settle_quota(v_id, 0) = 'ok' THEN v_released := v_released + 1; END IF;
  END LOOP;
  RETURN v_released;
END $$;

-- Outcomes: ok, batch_closed, batch_limit, period_limit,
--   in_progress (the same upload is still running), already_done (the same upload was charged).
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

-- Down Migration
DROP FUNCTION app.reserve_quota(uuid, uuid, uuid, integer, interval);
DROP FUNCTION app.release_expired_quota(uuid);
DROP FUNCTION app.settle_quota(uuid, integer);
DROP TABLE app.quota_reservations, app.usage_records;
DROP FUNCTION app.current_period();
