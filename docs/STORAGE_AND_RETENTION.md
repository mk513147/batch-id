# Storage and retention

## Where files are

| | API | Image worker |
|---|---|---|
| Production (not deployed) | R2 bucket binding | R2's S3 API |
| Development | R2 simulated by Wrangler, in `apps/api/.wrangler` | The same files, through `apps/api/dev/worker.ts` |

Files have random names. The name a user gave a file is kept only in the database, for display.

## Life of an upload

1. The API checks the limits, holds quota, and records the file with a deletion time one hour away.
2. The file streams into storage.
3. If it is accepted, the deletion time is removed. If not, the API deletes the file at once.
4. The image worker extracts photos from ZIP files, then deletes the ZIP.

A file therefore always has a deletion time until it is accepted, so an interrupted upload cannot leave one behind.

## Previews and final photos

Each photo has at most one preview and one final photo. A final photo is scheduled for deletion as soon as its crop, size or format changes, and is no longer served from that moment. Originals are never changed.

## Cleanup now

The image worker runs cleanup every minute and after each job. It ends abandoned uploads, returns their quota and deletes files whose time has come. `stored_objects.deleted_at` is set only after storage confirms the deletion. Failures are retried after 1 minute, then at growing intervals up to 6 hours.

**Cleanup runs only while the image worker runs.**

## Not implemented until Stage 6

- Deleting expired batches. Their expiry is already fixed at creation from the plan, and later plan changes do not alter it.
- Delete Now, batch history and downloading a whole batch.
- An R2 lifecycle rule, longer than the longest plan, to catch anything cleanup misses.
