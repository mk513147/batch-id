# Storage and retention

The privacy policy (`apps/web/src/features/legal/PrivacyPage.tsx`) tells users what this page describes. Change both together.

## Where files are

| | |
|---|---|
| Production | A private R2 bucket |
| Development | R2 simulated by Wrangler, in `apps/api/.wrangler` |

Files have random names. The name a user gave a file is kept only in the database, for display.

## What is stored

Only finished photos. Originals are opened and cropped in the browser and never sent. With each finished photo the database keeps its file name, the SHA-256 and pixel size of the original, its crop and its warnings, but no face positions.

For accounts that share the free allowance, each charge for a photo also keeps the random ID of the browser that saved it. Like the number of photos, it stays after the batch is deleted.

Until they are saved, crops and originals exist only in the memory of the browser tab. Reloading or closing it loses them, after a warning. To change a saved photo later, the user chooses the original again. The app recognises it by its SHA-256 and restores the crop.

## Life of a finished photo

1. The API checks the limits, holds quota, and records the file with a deletion time one hour away.
2. The file streams into storage, which verifies its checksum. The API then checks its format and pixel size.
3. An upload that takes longer than 50 minutes is broken off, so no file can arrive after its deletion time.
4. If the photo is accepted, the deletion time is removed. If not, it stays set, and cleanup deletes the file.
5. Saving a photo again schedules its earlier version for deletion.

A file therefore always has a deletion time until it is accepted, so an interrupted save cannot leave one behind.

## Cleanup

Cloudflare runs cleanup every minute (`triggers` in `apps/api/wrangler.jsonc`, code in `apps/api/src/modules/batches/cleanup.ts`). In development, `npm run dev:api` does the same while it runs. It closes expired batches, ends abandoned saves, returns their quota, ends plans whose paid time has passed and deletes files whose time has come, up to 50 batches and 500 files a run. `stored_objects.deleted_at` is set only after storage confirms the deletion. Failures are retried after 1 minute, then at growing intervals up to 6 hours.

## Retention policy

- **How long:** the plan's `retention_days`, counted from when the batch is created. The expiry is fixed then, and later plan changes do not alter it.
- **What is deleted:** all files of the batch, then everything the database knows about the photos.
- **What remains:** the batch's dates, photo size and number of photos, for the user's history.
- **Sooner:** "Delete now" on the batch page does the same at once.

## How a batch is deleted

1. When it expires or the user deletes it, the batch can no longer be opened. Its crops are erased.
2. Its files are deleted, and the time is recorded when storage confirms it. When the user deletes a batch, this normally happens within the same request. Cleanup does it otherwise.
3. Only when every file is confirmed does the batch change from "deleting" to "deleted".

A crash or storage failure in between leaves the batch at "deleting", and cleanup continues where it stopped. A file still arriving at that moment is deleted after at most an hour. The batch waits for them.

## How a user is deleted

1. An administrator deletes them. Their sign-in at Supabase is removed, their email address erased and all their batches closed.
2. Cleanup deletes the files, usually within a minute.
3. After a day, cleanup removes the rest: plan, usage, history and own photo sizes. Until then, an empty row stops a session that is still open from creating the account again.

Daily backups on the owner's computer keep the account details for up to 30 more days, but nothing about photos. After restoring one, delete again the users who were deleted since. See [Backups](DEVELOPMENT_GUIDE.md#backups).

## Downloads

Files are sent only to the signed-in owner, straight from storage. A ZIP download is put together while it is sent, so no extra copy is stored. If a file is missing, the download fails instead of being incomplete. The limit is 4 GB.

## For production

A lifecycle rule on the R2 bucket deletes files after 35 days, a few more than the longest plan. Raise it before adding a plan that keeps photos longer. It catches anything cleanup misses, for example after restoring a database backup.
