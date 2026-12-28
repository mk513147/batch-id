-- Up Migration

ALTER TABLE app.plans
  -- Whether each photo can have a background colour of its own.
  ADD COLUMN single_backgrounds boolean NOT NULL DEFAULT false;
UPDATE app.plans SET single_backgrounds = true WHERE id = 'pro';

ALTER TABLE app.users ADD COLUMN paid_until date;
COMMENT ON COLUMN app.users.paid_until IS
  'Last day the user has paid for, as recorded by an administrator. For information only: the plan does not end by itself';

-- Down Migration
ALTER TABLE app.users DROP COLUMN paid_until;
ALTER TABLE app.plans DROP COLUMN single_backgrounds;
