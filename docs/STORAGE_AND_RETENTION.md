# Storage and retention

## Where files are

| | API | Image worker |
|---|---|---|
| Production (not deployed) | R2 bucket binding | R2's S3 API |
| Development | R2 simulated by Wrangler, in `apps/api/.wrangler` | The same files, through `apps/api/dev/worker.ts` |

Files have random names. The name a user gave a file is kept only in the database, for display.

## Life of an upload

1. The API checks the limits, holds quota, and records the file with a deletion time one hour away.
2. The file streams into storage. An upload that takes longer than 50 minutes is broken off, so no file can arrive after its deletion time.
3. If it is accepted, the deletion time is removed. If not, the API deletes the file at once.
4. The image worker extracts photos from ZIP files, then deletes the ZIP.

A file therefore always has a deletion time until it is accepted, so an interrupted upload cannot leave one behind.

## Previews and final photos

Each photo has at most one preview and one final photo. A final photo is scheduled for deletion as soon as its crop, size or format changes, and is no longer served from that moment. Originals are never changed.

## Cleanup now

The image worker runs cleanup every 10 seconds while idle, and after each job. It closes expired batches, ends abandoned uploads, returns their quota and deletes files whose time has come. `stored_objects.deleted_at` is set only after storage confirms the deletion. Failures are retried after 1 minute, then at growing intervals up to 6 hours.

**Cleanup runs only while the image worker runs.**

## Retention policy

- **How long:** the plan's `retention_days`, counted from when the batch is created. The expiry is fixed then, and later plan changes do not alter it.
- **What is deleted:** originals, previews, final photos and ZIP files, then everything the database knows about the photos.
- **What remains:** the batch's dates, photo size and number of photos, for the user's history.
- **Sooner:** "Delete now" on the batch page does the same at once.

## How a batch is deleted

1. When it expires or the user deletes it, the batch can no longer be opened. Its jobs stop and its face positions are erased.
2. Cleanup deletes each file and records when storage confirms it.
3. Only when every file is confirmed does the batch change from "deleting" to "deleted".

A crash or storage failure in between leaves the batch at "deleting", and cleanup continues where it stopped. A file still being uploaded at that moment is deleted by the API when it arrives. If the API was interrupted, cleanup deletes it after at most an hour; for a file the image worker was writing, after at most 6 hours. The batch waits for them.

## Downloads

Files are sent only to the signed-in owner, straight from storage. A ZIP download is put together while it is sent, so no extra copy is stored. If a file is missing, the download fails instead of being incomplete. The limit is 4 GB.

## For production

Add a lifecycle rule to the R2 bucket that deletes files older than the longest plan plus a few days. It catches anything cleanup misses, for example after restoring a database backup.
