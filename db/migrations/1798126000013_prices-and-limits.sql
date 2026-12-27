-- Up Migration

-- Whole rupees and dollars, for display. Payments are arranged outside the application.
ALTER TABLE app.plans
  ADD COLUMN inr_per_month integer NOT NULL DEFAULT 0 CHECK (inr_per_month >= 0),
  ADD COLUMN inr_per_year integer NOT NULL DEFAULT 0 CHECK (inr_per_year >= 0),
  ADD COLUMN usd_per_month integer NOT NULL DEFAULT 0 CHECK (usd_per_month >= 0),
  ADD COLUMN usd_per_year integer NOT NULL DEFAULT 0 CHECK (usd_per_year >= 0);

UPDATE app.plans SET max_images_per_batch = 10, max_upload_bytes = 100000000 WHERE id = 'free';
UPDATE app.plans SET max_images_per_batch = 100, max_images_per_period = 1000,
  max_upload_bytes = 600000000, max_unzipped_bytes = 1000000000,
  inr_per_month = 149, inr_per_year = 999, usd_per_month = 5, usd_per_year = 39 WHERE id = 'basic';
-- A ZIP file is opened in the browser's memory, so its limit stays.
UPDATE app.plans SET max_images_per_batch = 500, max_upload_bytes = 2500000000,
  inr_per_month = 399, inr_per_year = 2999, usd_per_month = 15, usd_per_year = 119 WHERE id = 'pro';

-- Down Migration
UPDATE app.plans SET max_images_per_batch = 5, max_upload_bytes = 50000000 WHERE id = 'free';
UPDATE app.plans SET max_images_per_batch = 50, max_images_per_period = 500,
  max_upload_bytes = 300000000, max_unzipped_bytes = 500000000 WHERE id = 'basic';
UPDATE app.plans SET max_images_per_batch = 200, max_upload_bytes = 1000000000 WHERE id = 'pro';

ALTER TABLE app.plans
  DROP COLUMN inr_per_month, DROP COLUMN inr_per_year, DROP COLUMN usd_per_month, DROP COLUMN usd_per_year;
