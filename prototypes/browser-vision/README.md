# Browser photo processing prototype

Finds the face, proposes a crop and makes the final photo on the user's own device. It is a test of whether the Python image worker can be replaced. The app does not use it.

It runs the same two face models as the worker, with [LiteRT.js](https://www.npmjs.com/package/@litertjs/core) (Apache-2.0), served from our own address.

## Try it

Requires `npm install` and `npm run worker:setup` in the project root first.

```
cd prototypes/browser-vision
npm install
node serve.mjs          # open http://127.0.0.1:5180
```

## Test it

Requires `npm run dataset:download` in the project root. On macOS and Linux, Python is `.venv/bin/python`.

```
..\..\services\worker\.venv\Scripts\python.exe test/suite.py record          # Python's results, once
node test/browser.mjs chrome                                                 # the browser's results
..\..\services\worker\.venv\Scripts\python.exe test/suite.py replay chrome   # the worker's accuracy tests on them
node test/compare.mjs chrome                                                 # photo by photo
node test/page.mjs chrome                                                    # uses the page like a person

..\..\services\worker\.venv\Scripts\python.exe test/samples.py
node test/measure.mjs speed                                                  # or batch, slow, files, large, download
..\..\services\worker\.venv\Scripts\python.exe test/finals.py                # after "files"
```

`msedge`, `firefox` and `webkit` work in place of `chrome`. Install the last two with `playwright-core`.

## Files

| File | Purpose |
|---|---|
| `src/faces.ts`, `src/analysis.ts` | Ports of `vision/faces.py` and `vision/analysis.py` |
| `src/pixels.ts` | The OpenCV operations those need |
| `src/render.ts` | Final photo: straighten, resize, DPI |
| `src/complete.ts` | Refuses cut-off files, which Safari would accept |
| `src/canvas.ts` | Fallback for browsers without `OffscreenCanvas` |
| `fixed-batch.mjs` | Prepares the models for LiteRT.js. The weights are unchanged |
| `serve.mjs` | Builds and serves the page with the app's Content-Security-Policy |

## What the app would need

- `script-src 'self' 'wasm-unsafe-eval'` in the Content-Security-Policy. Without it, browsers refuse WebAssembly.
- `blob:` in `img-src`, to show finished photos before they are uploaded.
- ZIP extraction, a limit on photo dimensions before decoding, and looking for a face only in an area the user chose. None of these are in the prototype.
