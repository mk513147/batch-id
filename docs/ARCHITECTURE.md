# Architecture

```
Browser ──> API (Cloudflare Workers) ──> PostgreSQL
(finds faces,        └──> Private object storage (finished photos only)
 crops photos)
```

| Part | Location | Responsibility |
|---|---|---|
| Web app | `apps/web` | React user interface. Opens ZIP files, finds faces and makes the finished photos (`src/processing`) |
| API | `apps/api` | Accounts, plans, quota, administration, saving, downloads, scheduled deletion |
| Contracts | `packages/contracts` | Response schemas shared by the web app and API |
| Migrations | `db/migrations` | The only definition of the database schema |

## Working on a batch

`apps/web/src/features/workspace` holds the photos of one batch in the memory of the tab: originals, crops and previews. The pages of the batch share it, and leaving them clears it. The server learns about a photo only when its finished version is saved. A photo is identified by the SHA-256 of its original.

- **Loading screen:** covers the page while photos are prepared or saved. It asks the user to keep the tab open, keeps the screen on and shows progress in the tab's title. Looking at another tab does not stop the work.
- **Losing work:** leaving the batch, signing out, reloading or closing the tab asks first if anything is not saved.

## Hosting

Nothing is deployed.

| Part | Choice | Limits that shape the design |
|---|---|---|
| Web app | Cloudflare Pages, which passes `/api` to the Worker through a service binding | Same address as the API, so cookies stay first-party and no CORS is needed |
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
| 2026-12-24 | TypeScript 6.0, not 7.1 | typescript-eslint does not support 7.x yet |
| 2026-12-24 | API on Cloudflare Workers; no paid database and not Neon | Requested by the project owner |
| 2026-12-24 | Supabase over Aiven, Render and Prisma Postgres | Render's free database expires after 30 days; Prisma's operation cap is low; Aiven allows only 20 connections |
| 2026-12-24 | Everyone starts on the Free plan; paid plans are assigned by an administrator | Payments are outside Version 1 |
| 2026-12-24 | Supabase Auth for sign-in | Secure password hashing needs far more than 10 ms of CPU |
| 2026-12-24 | The API calls Supabase and keeps tokens in HttpOnly cookies | Page scripts cannot read tokens, and image previews can load with the session |
| 2026-12-24 | PKCE email links | Work with Supabase's default emails, keep tokens out of URLs, and are useless in another browser |
| 2026-12-24 | Quota rules are PostgreSQL functions | Checking a limit and using it up must be one step |
| 2026-12-24 | Plain SQL through `pg`, no query builder | Few queries, and the important logic is in SQL functions |
| 2026-12-24 | R2 simulated by Wrangler in development, not a folder on disk | The API runs the same storage code as in production |
| 2026-12-24 | One request per photo | Each photo has its own progress, retry and result |
| 2026-12-24 | A ZIP with more new photos than the limit is refused whole | Adding only some of them would be a silent choice about which photos to drop |
| 2026-12-24 | ZIP downloads are streamed uncompressed, using checksums saved when each photo is made | No second copy in storage, and almost no CPU time on Workers |
| 2026-12-24 | Files bypass Express in both directions | Copying them through JavaScript would exceed the CPU time of Workers |
| 2026-12-24 | Workbox through vite-plugin-pwa, caching only the application's own files | Maintained, and photographs must never be cached |
| 2026-12-24 | The editor is written for this application, without an image-editing library | It moves one image behind a frame. Browser features cover that |
| 2026-12-26 | Photos are processed in the browser, and only finished photos stored. Replaces an image worker written in Python, which was removed | Originals never leave the user's computer, and there is no worker to host |
| 2026-12-26 | Crops and originals are kept in the tab's memory only, not in the browser's storage | Private photos do not stay behind on shared computers. A reload before saving loses the work, so the app warns |
| 2026-12-26 | A photo counts towards the month when it is first saved | The server knows nothing about it earlier |
| 2026-12-26 | A Workers cron job deletes expired batches | No other service has to run |
| 2026-12-26 | The warning says to keep the tab open, not to stay on it | Other tabs can be used meanwhile. Only closing or reloading loses work |
| 2026-12-26 | LiteRT.js for the face models in the browser | Google's own runtime for the same model files. It contacts no other server |
| 2026-12-26 | What the Python worker found in the test photos is kept as a reference | It shows whether a change to the processing code changes results, without running Python |
| 2026-12-26 | Own ZIP reader in the browser, no library | Browsers can already decompress. What remains is small, and the limits against hostile files are ours |
| 2026-12-26 | Sign in with Google, or with an account an administrator creates. Email later | No email provider yet. One setting brings email back |
| 2026-12-26 | Free accounts used in one browser share one monthly allowance, recognised by a random ID in a cookie | Another Google account would otherwise give a new allowance. It costs nothing and collects nothing about the device. Limits by IP address would hit people who share a network, and fingerprinting would track people |
| 2026-12-27 | Prices on the Plans page, but no payment in the application. Users write to us, and an administrator assigns the plan | Enough for the first customers. Online payment and plans that end by themselves come later |
| 2026-12-27 | Backgrounds are replaced in the browser, with MODNet for every photo and BiRefNet lite only for photos the user picks | Originals still never leave the computer, and it costs nothing per photo. The large model gives better cutouts but is 192 MB and several times slower |
| 2026-12-27 | The background models run on the processor, not the graphics card | On a tested Intel graphics card, MODNet gave cutouts with holes and no error |
| 2026-12-30 | "Improve cutout" uses a larger Longpipe model together with the small one, instead of BiRefNet lite. Users can go back to the standard cutout | BiRefNet keeps whatever stands out, such as a sofa. The new pair leaves less background, is five times faster and downloads 29 MB instead of 192 MB |
| 2026-12-30 | Longpipe replaces MODNet as the model for every photo | On 93 real photos it left far less background and lost fewer shirts and faces. It is several times faster and a smaller download. MODNet keeps single loose hairs slightly better |
| 2026-12-28 | Plans end after the last paid day that an administrator recorded, and only then | Nobody has to keep track. Without a recorded date a plan goes on, so nobody loses theirs by an oversight |
| 2026-12-27 | New backgrounds are part of the plans, without credits. Free has a small monthly number | They cost us almost nothing, so they are a reason to choose a paid plan, not something to meter |

## Photo analysis

For each photo, in a background thread of the browser (`apps/web/src/processing`):

1. **Decode** at up to 1280 pixels, with the EXIF orientation applied. The original is never changed.
2. **Find faces** in all four orientations, because a sideways face can be found with misplaced points in the wrong one. The orientation with the highest score wins.
3. **Place points** on each face with the landmark model, twice: the first pass straightens the view for the second.
4. **Calculate the crop** from the eyes, chin and preset. The crown is estimated, because hair and hats hide it. The crop is moved or shrunk to stay inside the photo.
5. **Flag** anything a person should check.
6. **Make a preview** of up to 1280 pixels, for display only. It stays in the tab's memory.

Rotation corrects the eye line only above 1 degree, and never when confidence is low. Photos are not enlarged: a crop with fewer pixels than the output is flagged.

## New backgrounds

Only if the user chooses one, for the whole batch or, on the Pro plan, for single photos. A photo's own background wins over that of the batch. Starts when all photos are cropped, and goes on while the user checks them:

1. **Draw the crop** at about 512 pixels wide. If the background was chosen before cropping, this happens while the photo is open for finding the face. Otherwise the next photo is drawn while the model works on the current one.
2. **Find the person** with the model, in a worker of its own. The models take only upright pictures, so square and wide crops get a grey area above them. One photo at a time, because the model uses several processor cores. This needs the `Cross-Origin-*` headers in `apps/web/public/_headers`; without them it still works, but slower.
   For "Improve cutout", the larger model works first. A part that only the small model found is kept if it has the colours of the person around it, such as a shirt, and otherwise left out, such as a sofa.
3. **Clean up** the result. Soft edges such as hair follow the colours of the photo, but only where person and background differ in colour. Faint traces are cleared. Other people and things that stand apart from the person with the face are removed.
4. **Check the face.** If a part of its middle is missing, the photo is marked for a look. Other mistakes are not noticed.
5. **When saving**, enlarge the result to the finished size, take the old background's colour out of soft edges such as hair, and put the new colour behind. Pixels that are fully the person are not changed.

A new crop needs a new cutout, but a new colour does not. A photo whose cutout failed is never saved with its original background instead.

## Final photos

1. **Cut** the area around the crop out of the original at full resolution, and turn it the right way up.
2. **Convert** 16-bit, CMYK and grey photos, and those with a colour profile, to 8-bit sRGB. Transparent areas become white.
3. **Straighten and resize** with Lanczos filters, to exactly the requested size.
4. **Encode once**, as JPEG (highest quality, full colour resolution) or PNG, with the DPI value.

Other metadata, such as location and camera, is left out of final photos. A photo is enlarged only if the user asked for it.

The crop rules in `packages/contracts/src/crop.ts` are shared by the web app and the API, and tested with `tests/fixtures/crop-cases.json`.

## Sign-in

There are three ways to get an account: signing in with Google, being given one by an administrator, and creating one by email. The last needs an email provider and is off until `EMAIL_ENABLED` is `on`, together with password reset.

1. The browser sends credentials to the API, which passes them to Supabase and stores the returned tokens in cookies. With Google, the browser goes to Google through Supabase and comes back with a one-time code, which the API exchanges for the tokens.
2. On each request the API checks the access token's signature locally, using Supabase's public keys.
3. An expired access token is renewed with the refresh token. If Supabase rejects it, the session is cleared; during an outage it is kept.
4. The first authenticated request creates the user's row and default subscription (`app.ensure_user`).

## Before launch

1. **Set up Google sign-in** for the production project, and `CONTACT_URL` for people without a Google account. An email (SMTP) provider can follow later: connect it in Supabase, then set `EMAIL_ENABLED` to `on`.
2. **Production resources:** done on 2026-12-27. See [Deploy](DEVELOPMENT_GUIDE.md#deploy). The live site shares its Supabase project with development, so both have the same sign-in accounts.
3. **Confirm the limits and prices** of the hosting plans, including rate limiting on Workers. In the first live test, requests used 2 to 26 ms of CPU time. The Free plan allows 10 ms and stopped none of them, but may do so under load. Workers Paid removes that risk.
4. **Database backups:** Supabase Free has none, so a copy is made on the owner's computer every day. See [Backups](DEVELOPMENT_GUIDE.md#backups).
5. **Check the privacy policy** at `/privacy`, and set `OPERATOR_NAME` and `CONTACT_URL`, which it shows. It promises that accounts are deleted on request, which an administrator does on the admin page.
6. **Test by hand** as listed in [TESTING.md](TESTING.md#check-by-hand-before-release).
