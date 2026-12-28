# Database design

The schema is defined by the files in `db/migrations`. All tables are in the `app` schema.

## Migration rules

- Plain SQL files in `db/migrations`, created with `npm run db:new -- <name>`.
- Each file has `-- Up Migration` and `-- Down Migration` sections. A migration that deletes data for good has no way back, says so, and leaves the second one out.
- Never edit a migration that has been applied elsewhere. Add a new one.
- Never drop or rewrite data without the project owner's approval.
- Use only features available in PostgreSQL 17, so hosted versions stay compatible.
- Put application tables in a private schema, not `public`. Supabase can expose `public` tables through its automatic Data API, which must also be turned off.

## Tables

| Table | Purpose |
|---|---|
| `plans` | Limits, retention and output formats |
| `users` | One row per Supabase Auth user, with the same ID. `is_admin` opens the admin page and is set only from the command line. `is_managed` marks accounts created by an administrator. `paid_until` is the last day paid for (UTC), as an administrator recorded it. The plan ends after it. `suspended_at` blocks a user, and `deleted_at` starts the deletion |
| `subscriptions` | Plan history. At most one active row per user |
| `usage_records` | Photos used and reserved per user and calendar month (UTC) |
| `quota_reservations` | Quota held for one photo while it is being saved, and what was charged. `device_id` is the random ID of the browser, kept only for accounts that share the free allowance. `background_period` is the month in which the photo was first saved with a new background |
| `upload_batches` | Lifecycle and `expires_at`, fixed at creation |
| `images` | One row per saved photo: name, checksum of the original, size, flags, crop and new background |
| `stored_objects` | One row per finished photo in storage, so each deletion is confirmed and retried. It is in use while `delete_after` is null |
| `crop_presets` | Output sizes and face position. `user_id` is null for shared presets |

There is no `sessions` table: Supabase Auth manages sessions.

Composite foreign keys such as `(batch_id, user_id)` stop a row from pointing at another user's batch.

## Functions

| Function | Purpose |
|---|---|
| `ensure_user` | Creates or updates a user, with the default plan. Returns `active`, `suspended` or `deleted` |
| `delete_user` | Erases the email of a user and closes all batches |
| `finish_deleted_users` | Removes what is left of users deleted a day ago, once their files are gone |
| `set_plan` | The only way to change a plan. Payment integration would call it with a new `source` |
| `add_managed_user` | Records an account that an administrator created in Supabase |
| `end_paid_plan` | Moves a user whose paid time has passed to the default plan. `users_past_paid_time` finds them |
| `shares_allowance` | Whether an account shares the free allowance of its browser: it is on the default plan and no administrator created it |
| `used_by_others` | Photos other accounts took from the allowance shared in a browser this month |
| `reserve_quota` | Checks the batch and month limits, and the shared free allowance, and holds quota for one photo |
| `settle_quota` | Charges accepted photos and returns the rest |
| `release_expired_quota` | Returns quota held by abandoned saves |
| `set_size` | Sets the photo size of an open batch and removes finished photos of another size |
| `begin_save` | Checks the plan's limits, holds quota and registers the finished photo about to be stored |
| `finish_save` | Adds a stored finished photo or replaces its earlier version, and charges it the first time |
| `cancel_save` | Ends a failed save, returning its quota |
| `remove_output` | Takes a finished photo out of an open batch |
| `photo_key` | Makes the quota key of a photo from its checksum, so saving it again in the same batch is free |
| `close_batch` | Starts deleting a batch: closes it, erases its crops and schedules its files for deletion |
| `finish_deleted_batches` | Marks a batch as deleted once all its files are gone, and removes its photos from the database |
| `discard_output` | Schedules deletion of a finished photo |

Functions that change a user's data lock the user's row first. Parallel saves by one user therefore take turns and cannot exceed a limit, and no two operations can block each other forever. Saving a photo again never charges twice. Changing plans does not reset usage.

## Crops

`images.crop` holds `centreX`, `centreY`, `width`, `height` and `angle`: a rectangle around a centre, turned clockwise by `angle` degrees. Positions are in pixels of the original after applying its EXIF orientation, so a crop never depends on a preview's size.

A preset's `eye_line` is the distance from the top to the eyes, and `head_height` the distance from chin to crown, both as fractions of the output height. The shared presets are named by size only. Their face positions are starting values, not any country's rules. A removed preset keeps its row, with `removed_at` set, because batches may still use it.

## After deletion

A deleted batch keeps only its row in `upload_batches`: dates, photo size and `photo_count`. File names, checksums, flags and crops are removed. Quota records stay, so deleting photos does not give the monthly allowance back.

## Changing plan limits

Update the `plans` row; no code change is needed. For example:

```sql
UPDATE app.plans SET max_images_per_period = 100 WHERE id = 'free';
```

`max_backgrounds_per_period` limits new backgrounds a month; null means all photos. `full_backgrounds` allows other colours than white, transparency and improved cutouts. `single_backgrounds` allows single photos another colour than their batch. Only the web app checks this one: the API sees one photo at a time, and a batch whose background was just changed looks the same.

Prices are in the same row (`inr_per_month`, `inr_per_year`, `usd_per_month`, `usd_per_year`), in whole rupees and dollars. They are only shown on the Plans page. Payment is arranged with the user outside the application, and an administrator then assigns the plan and records until when it is paid. After that day, cleanup moves the user to the default plan. A plan without a recorded payment has no end.
