-- Up Migration

-- Set only from the command line (npm run admin:grant). No request can change it.
ALTER TABLE app.users ADD COLUMN is_admin boolean NOT NULL DEFAULT false;

-- Down Migration
ALTER TABLE app.users DROP COLUMN is_admin;
