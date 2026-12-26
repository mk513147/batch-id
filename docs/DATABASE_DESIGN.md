# Database design

The schema is defined by the files in `db/migrations`. All tables are in the `app` schema.

## Migration rules

- Plain SQL files in `db/migrations`, created with `npm run db:new -- <name>`.
- Each file has `-- Up Migration` and `-- Down Migration` sections.
- Never edit a migration that has been applied elsewhere. Add a new one.
- Never drop or rewrite data without the project owner's approval.
- Use only features available in PostgreSQL 17, so hosted versions stay compatible.
- Put application tables in a private schema, not `public`. Supabase can expose `public` tables through its automatic Data API, which must also be turned off.

## Tables

| Table | Purpose | In use |
|---|---|---|
| `plans` | Limits, retention and output formats | Yes |
| `users` | One row per Supabase Auth user, with the same ID | Yes |
| `subscriptions` | Plan history. At most one active row per user | Yes |
| `usage_records` | Photos used and reserved per user and calendar month (UTC) | Yes |
| `quota_reservations` | Quota held by one upload until it finishes or expires | Yes |
| `upload_batches` | Lifecycle and `expires_at`, fixed at creation | Yes |
| `uploads` | One row per file sent, with its result | Only by the old server processing |
| `images` | One row per saved photo: name, checksum of the original, size, flags and crop. Face positions only for photos processed on the server | Yes |
| `stored_objects` | One row per stored file, so each deletion is confirmed and retried | Yes |
| `processing_jobs` | Job queue with attempts and leases | Only by the old server processing |
| `crop_presets` | Output sizes and face position. `user_id` is null for shared presets | Yes, three shared sizes and users' own |

There is no `sessions` table: Supabase Auth manages sessions.

Composite foreign keys such as `(batch_id, user_id)` stop a row from pointing at another user's batch.

## Functions

| Function | Purpose |
|---|---|
| `ensure_user` | Creates or updates a user, with the default plan |
| `set_plan` | The only way to change a plan. Payment integration would call it with a new `source` |
| `reserve_quota` | Checks both limits and holds quota for one upload |
| `settle_quota` | Charges accepted photos and returns the rest |
| `release_expired_quota` | Returns quota held by abandoned uploads |
| `set_size` | Sets the photo size of an open batch and removes finished photos of another size |
| `begin_save` | Checks the plan's limits, holds quota and registers the finished photo about to be stored |
| `finish_save` | Adds a stored finished photo or replaces its earlier version, and charges it the first time |
| `cancel_save` | Ends a failed save, returning its quota |
| `remove_output` | Takes a finished photo out of an open batch |
| `photo_key` | Makes the quota key of a photo from its checksum, so saving it again in the same batch is free |
| `begin_upload` | Checks the plan's limits, holds quota and registers the file about to be stored |
| `finish_upload` | Accepts a stored photo and charges it, or queues a ZIP |
| `finish_extraction` | Adds a ZIP's photos and charges them, all or nothing |
| `reject_upload` | Ends an upload and returns its quota |
| `submit_batch` | Closes a batch to uploads and queues its photos |
| `fail_image` | Marks a photo as failed and returns it to the monthly allowance |
| `open_for_editing` | Locks a batch and checks that its photos can be changed |
| `save_crops`, `reset_crop`, `skip_photo` | Change photos and discard their final versions |
| `realign_photo` | Queues a new search for the face |
| `change_size` | Queues all photos again for another size |
| `export_batch` | Checks the plan's formats and queues missing final photos |
| `close_batch` | Starts deleting a batch: stops its jobs, returns held quota and schedules its files for deletion |
| `finish_deleted_batches` | Marks a batch as deleted once all its files are gone, and removes its photos from the database |
| `discard_output` | Schedules deletion of a final photo and cancels its job |

Functions that change a user's data lock the user's row first, and so does the image worker before it records a result. Parallel uploads by one user therefore take turns and cannot exceed a limit, and no two operations can block each other forever. Repeating an upload with the same key never charges twice. Changing plans does not reset usage.

## Crops

`images.crop` holds `centreX`, `centreY`, `width`, `height` and `angle`: a rectangle around a centre, turned clockwise by `angle` degrees. Positions are in pixels of the original after applying its EXIF orientation, so a crop never depends on a preview's size. `auto_crop` keeps the automatic crop, for resetting.

A preset's `eye_line` is the distance from the top to the eyes, and `head_height` the distance from chin to crown, both as fractions of the output height. The shared presets are named by size only. Their face positions are starting values, not any country's rules. A removed preset keeps its row, with `removed_at` set, because batches may still use it.

## After deletion

A deleted batch keeps only its row in `upload_batches`: dates, photo size and `photo_count`. File names, checksums, face positions and crops are removed. Quota records stay, so deleting photos does not give the monthly allowance back.

## Changing plan limits

Update the `plans` row; no code change is needed. For example:

```sql
UPDATE app.plans SET max_images_per_period = 100 WHERE id = 'free';
```

The seeded limits are starting values, not business decisions.
