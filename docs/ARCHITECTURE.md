# Architecture

```
Browser ──> API (Cloudflare Workers) ──> PostgreSQL
(finds faces,        └──> Private object storage (finished photos only)
 crops photos)
```

| Part | Location | Responsibility |
|---|---|---|
| Web app | `apps/web` | React user interface. Opens ZIP files, finds faces and makes the finished photos (`src/processing`) |
| API | `apps/api` | Accounts, plans, quota, saving, downloads, scheduled deletion |
| Contracts | `packages/contracts` | Response schemas shared by the web app and API |
| Image worker | `services/worker` | No longer used by the app. Reference for the tests until it is removed |
| Migrations | `db/migrations` | The only definition of the database schema |

## Working on a batch

`apps/web/src/features/workspace` holds the photos of one batch in the memory of the tab: originals, crops and previews. The pages of the batch share it, and leaving them clears it. The server learns about a photo only when its finished version is saved. A photo is identified by the SHA-256 of its original.

- **Loading screen:** covers the page while photos are prepared or saved. It asks the user to keep the tab open, keeps the screen on and shows progress in the tab's title. Looking at another tab does not stop the work.
- **Losing work:** leaving the batch, signing out, reloading or closing the tab asks first if anything is not saved.

## Hosting

Nothing is deployed.

| Part | Choice | Limits that shape the design |
|---|---|---|
| Web app | Static files of the same Cloudflare Worker | Same address as the API, so cookies stay first-party and no CORS is needed |
| API | Cloudflare Workers | Free plan: 10 ms CPU and 128 MB memory per request, 100,000 requests a day, 100 MB request body |
| Database | Supabase Free, used as plain PostgreSQL | 500 MB, no backups, paused after a week without activity, 2 active projects |
| Database pooling | Cloudflare Hyperdrive | Free plan: 100,000 queries a day |
| Sign-in | Supabase Auth | Free up to 50,000 monthly users. Its own email sender reaches only project members, 2 emails an hour |
| Object storage | Cloudflare R2 | 10 GB-month free, then metered |

Consequences:

- **No CPU-heavy work in the API.** Images and ZIP files are handled in the browser, and passwords by Supabase.
- **Files stream between the browser and storage** and are never held in memory. Their bodies bypass Express (`apps/api/src/worker.ts`), because copying them through JavaScript would use too much CPU.
- **One connection per request.** Workers cannot share sockets between requests, so each request opens and closes a client. Saving a photo releases it while the file is arriving.
- **Hyperdrive query caching must be disabled.** Cached reads would return stale quota and ownership data.
- **Only standard PostgreSQL features are used**, so the database can move to another host by changing `DATABASE_URL`.

## Decisions

| Date | Decision | Reason |
|---|---|---|
| 2026-12-24 | PostgreSQL-backed job queue, no Redis | One less service to run |
| 2026-12-24 | asyncpg instead of psycopg | psycopg is LGPL-3.0 |
| 2026-12-24 | TypeScript 6.0, not 7.1 | typescript-eslint does not support 7.x yet |
| 2026-12-24 | API on Cloudflare Workers; no paid database and not Neon | Requested by the project owner |
| 2026-12-24 | Supabase over Aiven, Render and Prisma Postgres | Render's free database expires after 30 days; Prisma's operation cap is too low for a polling worker; Aiven allows only 20 connections |
| 2026-12-24 | Everyone starts on the Free plan; paid plans are assigned by an administrator | Payments are outside Version 1 |
| 2026-12-24 | Supabase Auth for sign-in | Secure password hashing needs far more than 10 ms of CPU |
| 2026-12-24 | The API calls Supabase and keeps tokens in HttpOnly cookies | Page scripts cannot read tokens, and image previews can load with the session |
| 2026-12-24 | PKCE email links | Work with Supabase's default emails, keep tokens out of URLs, and are useless in another browser |
| 2026-12-24 | Quota rules are PostgreSQL functions | The API and the Python worker need the same atomic rules |
| 2026-12-24 | Plain SQL through `pg`, no query builder | Few queries, and the important logic is in SQL functions |
| 2026-12-24 | R2 simulated by Wrangler in development, not a folder on disk | The API and worker run the same storage code as in production |
| 2026-12-24 | One request per photo, with a client-chosen key | Each photo has its own progress, retry and result |
| 2026-12-24 | A ZIP with more new photos than the limit is refused whole | Adding only some of them would be a silent choice about which photos to drop |
| 2026-12-24 | Google's face models in OpenCV, without the MediaPipe package | The package reports usage to Google with no documented way to turn it off |
| 2026-12-24 | Photos that cannot be decoded are returned to the monthly allowance | The user got nothing for them |
| 2026-12-24 | The editor sends only a crop; the image worker makes the final photo | The original stays untouched, and the browser never recompresses it |
| 2026-12-24 | ZIP downloads are streamed uncompressed, using checksums saved when each photo is made | No second copy in storage, and almost no CPU time on Workers |
| 2026-12-24 | Files bypass Express in both directions | Copying them through JavaScript would exceed the CPU time of Workers |
| 2026-12-24 | The image worker deletes expired batches, not a Workers cron job | It already deletes files and retries failures, and holds the lock against its own jobs |
| 2026-12-24 | Workbox through vite-plugin-pwa, caching only the application's own files | Maintained, and photographs must never be cached |
| 2026-12-24 | The editor is written for this application, without an image-editing library | It moves one image behind a frame. Browser features cover that |
| 2026-12-24 | Photos are turned with OpenCV, not Pillow | Pillow's rotation made photos slightly darker |
| 2026-12-26 | Photos will be processed in the browser, and only finished photos stored. The image worker stays until that is complete | Originals never leave the user's computer, and there is no worker to host |
| 2026-12-26 | Crops and originals are kept in the tab's memory only, not in the browser's storage | Private photos do not stay behind on shared computers. A reload before saving loses the work, so the app warns |
| 2026-12-26 | A photo counts towards the month when it is first saved | The server knows nothing about it earlier |
| 2026-12-26 | A Workers cron job deletes expired batches. Replaces the decision of 2026-12-24 | No other service has to run |
| 2026-12-26 | The warning says to keep the tab open, not to stay on it | Other tabs can be used meanwhile. Only closing or reloading loses work |
| 2026-12-26 | LiteRT.js for the face models in the browser | Google's own runtime for the same model files. It contacts no other server |
| 2026-12-26 | Own ZIP reader in the browser, no library | Browsers can already decompress. What remains is small, and the limits against hostile files are ours |

## Photo analysis

For each photo, in a background thread of the browser (`apps/web/src/processing`):

1. **Decode** at up to 1280 pixels, with the EXIF orientation applied. The original is never changed.
2. **Find faces** in all four orientations, because a sideways face can be found with misplaced points in the wrong one. The orientation with the highest score wins.
3. **Place points** on each face with the landmark model, twice: the first pass straightens the view for the second.
4. **Calculate the crop** from the eyes, chin and preset. The crown is estimated, because hair and hats hide it. The crop is moved or shrunk to stay inside the photo.
5. **Flag** anything a person should check.
6. **Make a preview** of up to 1280 pixels, for display only. It stays in the tab's memory.

Rotation corrects the eye line only above 1 degree, and never when confidence is low. Photos are not enlarged: a crop with fewer pixels than the output is flagged.

## Final photos

1. **Cut** the area around the crop out of the original at full resolution, and turn it the right way up.
2. **Convert** 16-bit, CMYK and grey photos to 8-bit RGB. An RGB colour profile is kept.
3. **Straighten and resize** with Lanczos filters, to exactly the requested size.
4. **Encode once**, as JPEG (quality 95, full colour resolution) or PNG, with the DPI value.

Other metadata, such as location and camera, is left out of final photos. A photo is enlarged only if the user asked for it.

The crop rules in `packages/contracts/src/crop.ts` are tested against the image worker's with `tests/fixtures/crop-cases.json`.

## Sign-in

1. The browser sends credentials to the API, which passes them to Supabase and stores the returned tokens in cookies.
2. On each request the API checks the access token's signature locally, using Supabase's public keys.
3. An expired access token is renewed with the refresh token. If Supabase rejects it, the session is cleared; during an outage it is kept.
4. The first authenticated request creates the user's row and default subscription (`app.ensure_user`).

## Before launch

1. **Remove the image worker and the old upload routes**, which the app no longer uses.
2. **Choose an email (SMTP) provider** for Supabase. Its own sender reaches only project members.
3. **Create the production resources:** Supabase project, R2 bucket with a lifecycle rule, and Hyperdrive with query caching disabled. Put its ID in `apps/api/wrangler.jsonc`.
4. **Confirm the limits and prices** of the chosen plans, including CPU time and rate limiting on Workers.
5. **Set up database backups.** Supabase Free has none.
6. **Publish a privacy policy**, and decide how users can have their account deleted.
7. **Test by hand** as listed in [TESTING.md](TESTING.md#check-by-hand-before-release).
