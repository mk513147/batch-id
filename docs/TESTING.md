# Testing

| Suite | Command | Needs |
|---|---|---|
| API, contracts and web unit tests | `npm test` | Nothing |
| Integration tests | `npm run test:integration` | `TEST_DATABASE_URL` |
| End-to-end tests in a browser | `npm run test:e2e` | `npm run build`, for one check of the finished files `npm run worker:setup`, `npm run dataset:download`, `TEST_DATABASE_URL`, Chrome or Edge |
| Image worker | `npm run worker:test` | `npm run worker:setup` |
| Face detection accuracy | `npm run worker:test:accuracy` | `npm run worker:setup`, `npm run dataset:download` |
| Photo processing in the browser | `npm run test:processing` | `npm run dataset:download`, `npm run worker:setup`, once `npm run test:processing:record` |
| Image worker with a database | `npm run worker:test:integration` | `npm run worker:setup`, `TEST_DATABASE_URL` |

Apply migrations to the test database first by running `npm run db:migrate` with `DATABASE_URL` set to the test URL.

Sign-in tests use a stand-in for Supabase (`apps/api/tests/support/fake-supabase.ts`) written from its API reference. They prove how this application behaves, not how Supabase behaves, so check sign-up, sign-in and password reset by hand against a real project before release.

Integration tests fail, rather than skip, when `TEST_DATABASE_URL` is missing, and refuse any database whose name does not end in `_test`.

Run the three database suites one after the other. They share the test database and its job queue.

Unit tests run in Node.js, not the Workers runtime, and web tests run without layout and with a stand-in for photo processing. The end-to-end tests cover all of it: they run the built web app and the API in the local Workers runtime, with only Supabase replaced. Run them after changing `apps/api/src/worker.ts`, API dependencies, the crop editor or the service worker.

## Face detection accuracy

Measured on 2026-12-24 with the 120 photos in [DATASET_LICENSES.md](DATASET_LICENSES.md), against boxes drawn by people. The tests fail if results fall clearly below these.

| Measure | Result |
|---|---|
| Faces found | 58 of 60 portraits, 13 of 14 small faces, 5 of 6 sideways |
| False faces in photos without people | 0 of 15 |
| Cut-off faces sent for review | 9 of 10 |
| Several people flagged as such | 10 of 15 |
| Portraits marked ready without review | 18 of 60, as many are taken at an angle, tightly framed or small |
| Eye position error, as a share of the distance between the eyes | Median 5.4%, 90% below 10.8% |
| Eye tilt after cropping | Median 1.0°, 90% below 2.8° (before: 4.1° and 20.4°) |
| Distance of the eyes from the preset's eye line, as a share of the output height | Median 1.7%, 90% below 5.8% |
| Known rotations of 10° to 180° | 12 of 12 found, 90% within 0.9° |
| Blurred by 1% of the shorter side | 12 of 12 flagged |
| Darkened to a quarter, or overexposed | 12 of 12 found |
| Time per photo | Median 150 to 180 ms on a 2-core PC, without download time |
| Peak memory at 65 megapixels | JPEG 80 to 260 MB, PNG 360 MB, transparent PNG 620 MB |
| Peak memory of a final photo at 65 megapixels | JPEG 480 to 670 MB, transparent PNG 880 MB, in at most 3.5 s |

Eye errors exclude photos already flagged for review as uncertain, turned or tilted. Including them, 90% are below 15.2%. The human boxes are themselves only approximate. Memory was measured by hand, not by the tests.

Known weaknesses:

- **Several people:** 5 of 15 photos were not flagged as such, mostly because a face was turned away or covered. All five were still sent for review for another reason.
- **Covered faces** (masks, hands, instruments) may not be found, or have misplaced points.
- **Crown:** estimated from the eyes and chin, so tall hair or a hat can reach the top edge.
- **The thresholds were chosen with the same photos** that measure them, so expect somewhat worse results on others. The set has few phone selfies and is not balanced by skin tone or age. Test with your own typical photos before release.

## Photo processing in the browser

The code in `apps/web/src/processing` replaces the image worker. Its tests run in a real browser and compare it with the worker, using the worker's own accuracy tests. Choose the browser with the `BROWSER` environment variable: `chrome` (the default), `msedge`, `firefox` or `webkit`. The last two must first be installed with `node node_modules/playwright-core/cli.js install firefox webkit`.

Measured on 2026-12-26 with the same 120 photos:

| Browser | Same faces and flags as the worker | Crops differ by, as a share of their height |
|---|---|---|
| Chrome 159, Edge 159 | 118 | Median 0.01%, at most 1.90% |
| Firefox 162 | 119 | Median 0.01%, at most 1.90% |
| WebKit 27.2 | 118 | Median 0.01%, at most 1.88% |

The WebKit that Playwright offers for Windows cannot draw in a worker, so there the code runs on the page. The app itself refuses to work in it, as in Safari before 16.4. Test Safari on a Mac by hand.

`node tests/processing/background-tab.ts` measures whether processing goes on while the user looks at another tab. In Chrome and Edge it was not slower over 10 seconds. Longer times were not measured.

## Security tests

| Threat | Where it is tested |
|---|---|
| Opening or changing another user's photos | `saving.test.ts`, `editing.test.ts`, `retention.test.ts`, `app.test.ts` (end to end) |
| Forged sessions and requests from other websites | `auth.test.ts`, `app.test.ts` (API) |
| Downloads after expiry or deletion | `retention.test.ts` |
| Broken, oversized or hostile ZIP files, and paths inside them | `zip.test.ts`, `test_archive.py`, `test_jobs.py` |
| Oversized files and files pretending to be finished photos | `saving.test.ts`, `uploads.test.ts`, `test_photo.py` |
| Using more than the quota through parallel requests | `saving.test.ts`, `quota.test.ts`, `uploads.test.ts`, `test_jobs.py` |
| Interrupted uploads | `uploads.test.ts`, `app.test.ts` (end to end) |
| Failed deletions and deleting during processing | `cleanup.test.ts`, `test_retention.py` |

## Check by hand before release

- Sign-up, sign-in and password reset with the real Supabase project.
- The whole journey in Safari on a Mac, including the loading screen.
- Installing the app, preparing photos and pinch zoom on an Android phone and an iPhone.
