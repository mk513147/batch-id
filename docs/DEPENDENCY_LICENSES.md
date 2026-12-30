# Dependency licences

Direct dependencies, checked on 2026-12-24 against npm. `npm audit` reported no known vulnerabilities. None has usage fees.

## Runtime

| Package | Version | Licence | Purpose |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | User interface |
| react-router | 8.5.5 | MIT | Page routing |
| @tanstack/react-query | 5.108.9 | MIT | Loading and caching API data in the web app |
| @fontsource-variable/hanken-grotesk | 5.3.0 | OFL-1.1 | The typeface, served with the web app and never from a font service |
| @litertjs/core | 2.6.0 | Apache-2.0 | Running the face models in the browser. Served with the web app |
| onnxruntime-web | 1.31.1 | MIT | Running the background models in the browser. Served with the web app |
| jose | 6.3.1 | MIT | Checking session token signatures |
| express | 5.3.0 | MIT | API framework |
| helmet | 9.0.0 | MIT | Security headers |
| pg | 8.23.1 | MIT | PostgreSQL client |
| pino | 10.4.0 | MIT | API logging |
| zod | 4.6.7 | MIT | Validation |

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
| sharp | 0.35.5 | Apache-2.0; bundles libvips, LGPL-3.0-or-later | Making and checking photos in tests. Not shipped |
| supertest | 7.3.2 | MIT | API tests |
| jsdom | 31.3.0 | MIT | Browser environment for tests |
| @testing-library/react, @testing-library/dom | 16.3.3, 10.4.2 | MIT | Component tests |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, globals | 10.17.0, 10.0.1, 8.77.0, 7.1.1, 17.15.1 | MIT | Linting |
| @types/* | see `package.json` files | MIT | Type definitions |

## Indirect dependencies outside MIT, ISC, BSD and Apache-2.0

All are development tools and are not shipped with the application.

| Package | Licence | Brought in by |
|---|---|---|
| lightningcss | MPL-2.0 | Vite, Tailwind |
| @img/sharp-* | Apache-2.0 AND LGPL-3.0-or-later, some also MIT; libvips parts LGPL-3.0-or-later | sharp, Wrangler's local runtime |
| glob, minimatch, lru-cache and similar | BlueOak-1.0.0 (permissive) | Build tools |
| caniuse-lite | CC-BY-4.0 | Build tools |
| @speed-highlight/core | CC0-1.0 | Wrangler |
| tslib | 0BSD | Build tools |

## Face models

Downloaded by `scripts/models.mjs`, which the build runs, from Google's `litert-community` pages on Hugging Face, and checked against the checksums in that file. Not committed to Git.

| Model | Licence | Purpose |
|---|---|---|
| MediaPipe BlazeFace, full range | Apache-2.0 | Finding faces |
| MediaPipe Face Mesh V2, from the Face Landmarker bundle | Apache-2.0 | Eyes, chin and head angles |

The background models come from Hugging Face too, are checked the same way, and are served from the app's own address:

| Model | Licence | Purpose |
|---|---|---|
| Longpipe, size `large` (`Longpipe/longpipe`) | MIT, code and weights. Its makers name [the pictures it was trained with](https://longpipe.dev/docs/licensing), all under licences that allow commercial use | Cutting out people |
| BiRefNet lite, 512 pixels (`studioludens/birefnet-lite-512`) | MIT | Cutting out people more carefully |

The bundle's expression model is not kept. Neither model identifies people. Google's own MediaPipe package is not used: it sends usage data to Google with no documented way to turn that off.

`package.json` makes workbox-build use glob 14.0.9, because the version it asks for has two known vulnerabilities. Remove the override once Workbox has updated.
