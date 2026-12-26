# Dependency licences

Direct dependencies, checked on 2026-12-24 against npm and PyPI. `npm audit` reported no known vulnerabilities. None has usage fees.

## Runtime

| Package | Version | Licence | Purpose |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | User interface |
| react-router | 8.5.5 | MIT | Page routing |
| @tanstack/react-query | 5.108.9 | MIT | Loading and caching API data in the web app |
| @fontsource-variable/hanken-grotesk | 5.3.0 | OFL-1.1 | The typeface, served with the web app and never from a font service |
| @litertjs/core | 2.6.0 | Apache-2.0 | Running the face models in the browser. Served with the web app |
| jose | 6.3.1 | MIT | Checking session token signatures |
| express | 5.3.0 | MIT | API framework |
| helmet | 9.0.0 | MIT | Security headers |
| pg | 8.23.1 | MIT | PostgreSQL client |
| pino | 10.4.0 | MIT | API logging |
| zod | 4.6.7 | MIT | Validation |
| asyncpg | 0.32.0 | Apache-2.0 | PostgreSQL client for the image worker |
| boto3 | 1.45.8 | Apache-2.0 | S3 client the image worker uses to reach R2 |
| opencv-python-headless | 5.1.0.95 | Apache-2.0; bundles FFmpeg, LGPL-2.1 | Running the face models |
| numpy | 2.5.5 | BSD-3-Clause and other permissive licences | Calculations on pixels |
| pillow | 13.0.0 | MIT-CMU | Decoding photos |

boto3 brings in botocore, s3transfer and tzdata (Apache-2.0), jmespath and urllib3 (MIT) and python-dateutil (BSD-3-Clause). The OSV database listed no known vulnerabilities for these versions.

## Development

| Package | Version | Licence | Purpose |
|---|---|---|---|
| typescript | 6.0.3 | Apache-2.0 | Type checking |
| vite, @vitejs/plugin-react | 8.4.6, 6.4.0 | MIT | Web build |
| tailwindcss, @tailwindcss/vite | 4.3.5 | MIT | Styling |
| wrangler | 4.177.0 | MIT OR Apache-2.0 | Local Workers runtime and bundling |
| vite-plugin-pwa, workbox-window | 2.0.0, 7.4.1 | MIT | Web app manifest and service worker, through Workbox. Small parts end up in the web app |
| playwright-core | 1.66.1 | Apache-2.0 | Driving an installed Chrome or Edge in end-to-end tests. Downloads no browser |
| node-pg-migrate | 9.0.1 | MIT | Migrations |
| vitest | 5.1.2 | MIT | Test runner |
| supertest | 7.3.2 | MIT | API tests |
| jsdom | 31.3.0 | MIT | Browser environment for tests |
| @testing-library/react, @testing-library/dom | 16.3.3, 10.4.2 | MIT | Component tests |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, globals | 10.17.0, 10.0.1, 8.77.0, 7.1.1, 17.15.1 | MIT | Linting |
| @types/* | see `package.json` files | MIT | Type definitions |
| pytest | 9.2.0 | MIT | Image worker tests |

## Indirect dependencies outside MIT, ISC, BSD and Apache-2.0

All are development tools and are not shipped with the application.

| Package | Licence | Brought in by |
|---|---|---|
| lightningcss | MPL-2.0 | Vite, Tailwind |
| @img/sharp-* | Apache-2.0 AND LGPL-3.0-or-later, some also MIT; libvips parts LGPL-3.0-or-later | Wrangler's local runtime |
| glob, minimatch, lru-cache and similar | BlueOak-1.0.0 (permissive) | Build tools |
| caniuse-lite | CC-BY-4.0 | Build tools |
| @speed-highlight/core | CC0-1.0 | Wrangler |
| tslib | 0BSD | Build tools |

## Notes on the image packages

- **FFmpeg (LGPL-2.1)** is a separate library inside every OpenCV package. This application never loads video. The LGPL allows this use. If the image worker is ever given to others, include its licence text, which ships with the package.
- **The headless OpenCV package** is used because the ordinary Linux packages also bundle Qt (LGPL-3.0), for windows this application does not have.
- **Pillow 13.0.0** has an open advisory. See [SECURITY.md](SECURITY.md).
- **The MediaPipe package is not used.** It sends usage data to Google with no documented way to turn that off. Its models are used without it.

## Face models

Downloaded by `npm run worker:setup` from Google's `litert-community` pages on Hugging Face and checked against the checksums in `services/worker/src/batchid_worker/vision/models.py`. Not committed to Git.

| Model | Licence | Purpose |
|---|---|---|
| MediaPipe BlazeFace, full range | Apache-2.0 | Finding faces |
| MediaPipe Face Mesh V2, from the Face Landmarker bundle | Apache-2.0 | Eyes, chin and head angles |

The bundle's expression model is not kept. Neither model identifies people.

`package.json` makes workbox-build use glob 14.0.9, because the version it asks for has two known vulnerabilities. Remove the override once Workbox has updated.
