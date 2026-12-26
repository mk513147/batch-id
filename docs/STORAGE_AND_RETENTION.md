# Storage and retention

## Where files are

| | API | Image worker |
|---|---|---|
| Production (not deployed) | R2 bucket binding | R2's S3 API |
| Development | R2 simulated by Wrangler, in `apps/api/.wrangler` | The same files, through `apps/api/dev/worker.ts` |

Files have random names. The name a user gave a file is kept only in the database, for display.

## What is stored

Only finished photos. Originals are opened and cropped in the browser and never sent. With each finished photo the database keeps its file name, the SHA-256 of the original, its crop and its warnings, but no face positions.

Until they are saved, crops and originals exist only in the memory of the browser tab. Reloading or closing it loses them, after a warning. To change a saved photo later, the user chooses the original again. The app recognises it by its SHA-256 and restores the crop.

## Life of a finished photo

1. The API checks the limits, holds quota, and records the file with a deletion time one hour away.
2. The file streams into storage, which verifies its checksum. The API then checks its format and pixel size.
3. If it is accepted, the deletion time is removed. If not, it stays set, and cleanup deletes the file.
4. Saving a photo again schedules its earlier version for deletion.

A file therefore always has a deletion time until it is accepted, so an interrupted save cannot leave one behind.

## Old server processing

The app no longer uploads originals. The routes for it still exist until the image worker is removed, and work as follows.

1. The API holds quota and records the file with a deletion time one hour away.
2. The file streams into storage. An upload that takes longer than 50 minutes is broken off, so no file can arrive after its deletion time.
3. If it is accepted, the deletion time is removed. If not, the API deletes the file at once.
4. The image worker extracts photos from ZIP files, then deletes the ZIP.

Each photo has at most one preview and one final photo. A final photo is scheduled for deletion as soon as its crop, size or format changes, and is no longer served from that moment. Originals are never changed.

## Cleanup

Cloudflare runs cleanup every minute (`triggers` in `apps/api/wrangler.jsonc`, code in `apps/api/src/modules/batches/cleanup.ts`). In development, `npm run dev:api` does the same while it runs. It closes expired batches, ends abandoned saves, returns their quota and deletes files whose time has come, up to 50 batches and 500 files a run. `stored_objects.deleted_at` is set only after storage confirms the deletion. Failures are retried after 1 minute, then at growing intervals up to 6 hours.

The image worker still has its own cleanup. Both can run together.

## Retention policy

- **How long:** the plan's `retention_days`, counted from when the batch is created. The expiry is fixed then, and later plan changes do not alter it.
- **What is deleted:** all files of the batch, then everything the database knows about the photos.
- **What remains:** the batch's dates, photo size and number of photos, for the user's history.
- **Sooner:** "Delete now" on the batch page does the same at once.

## How a batch is deleted

1. When it expires or the user deletes it, the batch can no longer be opened. Its jobs stop and its face positions are erased.
2. Its files are deleted, and the time is recorded when storage confirms it. When the user deletes a batch, this normally happens within the same request. Cleanup does it otherwise.
3. Only when every file is confirmed does the batch change from "deleting" to "deleted".

A crash or storage failure in between leaves the batch at "deleting", and cleanup continues where it stopped. A file still arriving at that moment is deleted after at most an hour. The batch waits for them.

## Downloads

Files are sent only to the signed-in owner, straight from storage. A ZIP download is put together while it is sent, so no extra copy is stored. If a file is missing, the download fails instead of being incomplete. The limit is 4 GB.

## For production

Add a lifecycle rule to the R2 bucket that deletes files older than the longest plan plus a few days. It catches anything cleanup misses, for example after restoring a database backup.
