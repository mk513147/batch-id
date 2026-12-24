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
| `quota_reservations` | Quota held by one upload until it finishes or expires | From Stage 3 |
| `upload_batches` | Lifecycle and `expires_at`, fixed at creation | From Stage 3 |
| `images` | Status, quality flags, detection and crop settings | From Stage 3 |
| `stored_objects` | One row per stored file, so each deletion is confirmed and retried | From Stage 3 |
| `processing_jobs` | Job queue with attempts and leases | From Stage 4 |
| `crop_presets` | Output sizes and face position. `user_id` is null for shared presets | From Stage 5 |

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

Quota functions lock the user's row first, so parallel uploads by one user take turns and cannot exceed a limit. Repeating an upload with the same key never charges twice. Changing plans does not reset usage.

## Changing plan limits

Update the `plans` row; no code change is needed. For example:

```sql
UPDATE app.plans SET max_images_per_period = 100 WHERE id = 'free';
```

The seeded limits are starting values, not business decisions.
