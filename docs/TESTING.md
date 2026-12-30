# Testing

| Suite | Command | Needs |
|---|---|---|
| API, contracts and web unit tests | `npm test` | Nothing |
| Integration tests | `npm run test:integration` | `TEST_DATABASE_URL` |
| End-to-end tests in a browser | `npm run test:e2e` | `npm run build`, `npm run dataset:download`, `TEST_DATABASE_URL`, Chrome or Edge |
| Photo processing in the browser | `npm run test:processing` | `npm run dataset:download`, Chrome |

Apply migrations to the test database first by running `npm run db:migrate` with `DATABASE_URL` set to the test URL.

Sign-in tests use a stand-in for Supabase (`apps/api/tests/support/fake-supabase.ts`) written from its API reference. They prove how this application behaves, not how Supabase behaves, so check sign-up, sign-in and password reset by hand against a real project before release.

Integration tests fail, rather than skip, when `TEST_DATABASE_URL` is missing, and refuse any database whose name does not end in `_test`.

Run the integration and end-to-end tests one after the other. They share the test database.

Unit tests run in Node.js, not the Workers runtime, and web tests run without layout and with a stand-in for photo processing. The end-to-end tests cover all of it: they run the built web app and the API in the local Workers runtime, with only Supabase replaced. Run them after changing `apps/api/src/worker.ts`, API dependencies, the crop editor or the service worker.

## Photo processing in the browser

These tests run the code in `apps/web/src/processing` in a real browser. Choose it with the `BROWSER` environment variable: `chrome` (the default), `msedge`, `firefox` or `webkit`. The last two must first be installed with `node node_modules/playwright-core/cli.js install firefox webkit`. Add `-- --reporter=verbose` to see the measurements. A run takes one and a half to four minutes.

### Accuracy

Measured on 2026-12-26 in Chrome with the 120 photos in [DATASET_LICENSES.md](DATASET_LICENSES.md), against boxes drawn by people. The tests fail if results fall clearly below these.

| Measure | Result |
|---|---|
| Faces found | 58 of 60 portraits, 12 of 14 small faces, 5 of 6 sideways |
| False faces in photos without people | 0 of 15 |
| Cut-off faces sent for review | 9 of 10 |
| Several people flagged as such | 10 of 15 |
| Portraits marked ready without review | 18 of 60, as many are taken at an angle, tightly framed or small |
| Eye position error, as a share of the distance between the eyes | Median 5.4%, 90% below 10.6% |
| Eye tilt after cropping | Median 1.0°, 90% below 2.8° (before: 4.0° and 16.3°) |
| Distance of the eyes from the preset's eye line, as a share of the output height | Median 1.8%, 90% below 5.8% |
| Known rotations of 10° to 180° | 12 of 12 found, 90% within 0.7° |
| Blurred by 1% of the shorter side | 12 of 12 flagged |
| Darkened to a quarter, or overexposed | 12 of 12 found |

Eye errors exclude photos already flagged for review as uncertain, turned or tilted. Including them, 90% are below 15.5%. The human boxes are themselves only approximate.

Known weaknesses:

- **Several people:** 5 of 15 photos were not flagged as such, mostly because a face was turned away or covered. All five were still sent for review for another reason.
- **Covered faces** (masks, hands, instruments) may not be found, or have misplaced points.
- **Crown:** estimated from the eyes and chin, so tall hair or a hat can reach the top edge.
- **The thresholds were chosen with the same photos** that measure them, so expect somewhat worse results on others. The set has few phone selfies and is not balanced by skin tone or age. Test with your own typical photos before release.

### New backgrounds

`background.test.ts` replaces the backgrounds of a few photos with the real models. It takes about two minutes. To run only it: `npm run test:processing -- background`.

`node tests/processing/benchmark.ts <folder> <name> [small|large] [number of photos]` measures each step with your own photos, and puts all cutouts on sheets in `test-results/benchmark/<name>` to look at. Run it alone, because other work on the computer changes the times. Without a number it uses all photos.

Measured on 2026-12-30 in Chrome on a computer with 4 processor threads (Core i5-6200U), with 12 real photos taken with phones or of printed photos, one step after the other:

| Median time per photo | Before, with MODNet | Now, with Longpipe |
|---|---|---|
| Finding the face | 0.6 s | 0.3 s |
| Drawing the crop for the model | 0.8 s | 0.1 s |
| Cutting out the person | 3.5 s | 0.9 s |
| Finished photo with the new background | 1.3 s | 0.6 s |
| All together | 6.4 s | 1.9 s |

"Improve cutout" takes 1.6 seconds to cut out a photo. With BiRefNet lite, which it used before, it took 9.

In 93 such photos, judged by eye, about 24 cutouts with MODNet had parts of the background left or parts of the person missing. With Longpipe, 4 have small remains: a corner of a sofa, a light next to the hair, a speck at the neck, and some dark wall beside dark hair. "Improve cutout" removes the sofa and most of the light, clears the speck, and keeps the shirts that its larger model alone would lose. The dark wall beside dark hair stays. Such remains are not noticed, because only the face is checked. The settings were chosen with the same photos, so expect somewhat worse results on others.

### Comparison with the reference

The processing code was ported from a Python program, which has since been removed. What that program found in the same photos is kept in `tests/fixtures/dataset/expected.json`, and the tests compare every browser with it. If you improve the processing on purpose and results move away from this file, check the changed photos by eye first, then update the file.

| Browser | Photos with the same faces and flags | Crops differ by, as a share of their height |
|---|---|---|
| Chrome 159, Edge 159 | 118 | Median below 0.1%, at most 1.9% |
| Firefox 162 | 119 | Median below 0.1%, at most 1.9% |
| WebKit 27.2 | 118 | Median below 0.1%, at most 1.9% |

The WebKit that Playwright offers for Windows cannot draw in a worker, so there the code runs on the page. The app itself refuses to work in it, as in Safari before 16.4. Test Safari on a Mac by hand.

`node tests/processing/background-tab.ts` measures whether processing goes on while the user looks at another tab. In Chrome and Edge it was not slower over 10 seconds. Longer times were not measured.

## Security tests

| Threat | Where it is tested |
|---|---|
| Opening or changing another user's photos | `saving.test.ts`, `retention.test.ts`, `presets.test.ts`, `app.test.ts` (end to end) |
| Using admin functions without the right | `admin.test.ts` (integration), `app.test.ts` (end to end) |
| Forged sessions and requests from other websites | `auth.test.ts`, `app.test.ts` (API) |
| Downloads after expiry or deletion | `retention.test.ts` |
| Broken, oversized or hostile ZIP files, and paths inside them | `zip.test.ts` (web) |
| Oversized files and files pretending to be finished photos | `saving.test.ts`, `photo-processor.test.ts` |
| Using more than the quota through parallel requests | `saving.test.ts`, `quota.test.ts` |
| Getting a new free allowance with another account in the same browser | `quota.test.ts`, `saving.test.ts`, `app.test.ts` (end to end) |
| Taking over an account as an administrator | `admin.test.ts` (integration) |
| Interrupted saves | `saving.test.ts`, `cleanup.test.ts`, `app.test.ts` (end to end) |
| Failed deletions, and deleting while a photo is being saved | `cleanup.test.ts`, `saving.test.ts` |

## Check by hand before release

- Signing in with Google, and with an account created on the admin page, with the real Supabase project. With an email provider, also sign-up and password reset.
- The whole journey in Safari on a Mac, including the loading screen.
- Installing the app, preparing photos and pinch zoom on an Android phone and an iPhone.
