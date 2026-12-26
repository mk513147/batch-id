# API

JSON under `/api`. Every response has an `X-Request-Id` header and `Cache-Control: no-store`.

Success:

```json
{ "data": { "status": "ok" } }
```

Failure:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "Some fields are invalid.", "requestId": "…",
             "issues": [{ "path": "page", "message": "…" }] } }
```

Branch on `code`, never on `message`. `issues` appears only with `VALIDATION_FAILED`.

| Code | Status |
|---|---|
| `BAD_REQUEST` | 400 or another 4xx |
| `VALIDATION_FAILED` | 400 |
| `FORBIDDEN_ORIGIN` | 403 |
| `UNAUTHENTICATED` | 401 |
| `INVALID_CREDENTIALS` | 401 |
| `EMAIL_NOT_CONFIRMED` | 403 |
| `WEAK_PASSWORD`, `SAME_PASSWORD` | 400 |
| `LINK_EXPIRED`, `LINK_OTHER_BROWSER` | 400 |
| `PLAN_NOT_AVAILABLE` | 403 |
| `BATCH_CLOSED`, `BATCH_NOT_READY`, `BATCH_LIMIT`, `MONTH_LIMIT` | 409 |
| `INVALID_PHOTO` | 400 |
| `RATE_LIMITED` | 429 |
| `NOT_FOUND` | 404 |
| `PAYLOAD_TOO_LARGE` | 413 |
| `INTERNAL_ERROR` | 500 |
| `SERVICE_UNAVAILABLE` | 503 |

Requests other than GET, HEAD and OPTIONS must send an `Origin` header equal to `WEB_ORIGIN`. Browsers do this automatically.

## Endpoints

Photos are prepared in the browser, which saves finished ones in an `open` batch. Endpoints marked *old* belong to processing on the server. The app no longer uses them, and they will be removed with the image worker.

| Endpoint | Purpose |
|---|---|
| `GET /api/health/live` | The API is running |
| `GET /api/health/ready` | The API can reach the database; otherwise 503 |
| `GET /api/plans` | Available plans |
| `GET /api/account` | Email, plan and this month's usage. Requires a session |
| `PUT /api/account/plan` | Choose a self-service plan: `{ planId }`. Requires a session |
| `POST /api/auth/sign-up` | `{ email, password }`. Answers `email_sent` even if the account exists |
| `POST /api/auth/sign-in` | `{ email, password }` |
| `POST /api/auth/sign-out` | Always clears this browser's session |
| `POST /api/auth/recover` | `{ email }`. Answers `email_sent` even if there is no account |
| `POST /api/auth/link` | `{ flow, code }` from an emailed link; `flow` is `signup` or `recovery` |
| `POST /api/auth/password` | `{ password }`. Requires a session |
| `GET /api/presets` | Photo sizes the user can choose. All `/api/presets` endpoints require a session |
| `POST /api/presets` | `{ name, width, height, dpi, eyeLine, headHeight }`, in pixels and fractions of the height. Adds a size only this user can see, up to 20 |
| `DELETE /api/presets/:id` | Removes one of the user's own sizes. Batches that use it keep it |
| `POST /api/batches` | `{ requestKey }`, a UUID. Repeating it returns the same batch |
| `GET /api/batches` | Batch history, newest first, 20 at a time. Pass `next` as `?before=` for older ones |
| `GET /api/batches/:id` | The batch, its uploads and its photos. Poll it while an upload is `extracting`, a photo is `processing` or a final photo is `rendering` |
| `POST /api/batches/:id/process` | *Old.* `{ presetId }`. Closes the batch to uploads and queues its photos. Repeating it with the same size changes nothing |
| `PUT /api/batches/:id/size` | `{ presetId }`. Sets the photo size, which must happen before saving. Finished photos of another size are removed. *Old:* in a `submitted` batch, crops all photos again |
| `PUT /api/batches/:id/photos/:fingerprint` | Save a finished photo. See below |
| `POST /api/batches/:id/export` | *Old.* `{ format, enlarge }`. Makes the final photos that do not exist yet in this format |
| `GET /api/batches/:id/download` | All final photos as one ZIP file |
| `DELETE /api/batches/:id` | Delete the batch and all its files. See below |
| `PUT /api/batches/:id/uploads/:key` | *Old.* Upload one photo or ZIP. See below |
| `DELETE /api/batches/:id/uploads/:key` | *Old.* Cancel an unfinished upload. Finished uploads are returned unchanged |

All `/api/batches` endpoints require a session. Another user's batch is reported as `NOT_FOUND`.

Sessions are HttpOnly cookies. Except for sign-out, `/api/auth` requests are limited to about 20 a minute per IP address and per email. The input and output schemas are in `packages/contracts`.

## Batch status

| Status | Meaning |
|---|---|
| `open` | Accepts finished photos until it expires |
| `submitted` | *Old.* Processed on the server |
| `deleting` | Expired or deleted by the user. Nothing in it can be opened any more, but not all files are gone yet |
| `deleted` | Storage has confirmed the deletion of every file. `deletedAt` says when |

## Saving a finished photo

`PUT /api/batches/:id/photos/:fingerprint` with the raw file as the body. The fingerprint is the SHA-256 of the **original**, in hex. The original itself is never sent. Returns the photo.

| Header | Value |
|---|---|
| `Content-Type` | `application/octet-stream` |
| `X-Content-SHA256` | SHA-256 of the finished file, in hex |
| `X-Photo-Details` | URI-encoded JSON: `{ name, presetId, format, crc32, size, crop, flags }`. `crc32` is of the finished file, `size` of the original |

- **Checks:** the file must really have the format and the exact pixel size of the batch's photo size, and the plan must allow it. Otherwise nothing is stored or charged.
- **Counting:** a photo counts towards the month when it is first saved. Saving the same fingerprint again in the same batch replaces it and is free.
- **Retries** are safe. `INVALID_PHOTO` means the file is wrong and a retry will not help. `BATCH_NOT_READY` means the size was changed elsewhere: load the batch and set the size again.
- **Expired sessions** are not renewed here. On `UNAUTHENTICATED`, call `GET /api/account`, then retry.

`DELETE /api/batches/:id/photos/:photoId/output` takes a finished photo out of the batch.

## Photo results

| Photo status | Meaning |
|---|---|
| `pending` | The batch has not been processed yet |
| `processing` | Waiting for the image worker |
| `ready` | A crop was found and nothing looks wrong |
| `needs_review` | A crop exists, but `flags` says what a person should check |
| `skipped` | Left out of the final photos by the user |
| `failed` | The file cannot be processed. It no longer counts towards the month |

The flags are `no_face`, `multiple_faces`, `low_confidence`, `blurry`, `low_resolution`, `excessive_tilt`, `turned_away` and `tight_framing`.

`low_resolution` follows the current crop. The other flags describe the original.

## Editing photos on the server

*Old,* except for `GET …/output`.

These are below `/api/batches/:id/photos/:photoId`. Except for the files, they return the changed photo.

| Endpoint | Purpose |
|---|---|
| `PUT …/crop` | `{ crop: { centreX, centreY, height, angle } }`, in pixels of the original. Marks the photo as checked. The crop is moved or shrunk to stay inside the photo |
| `DELETE …/crop` | Return to the automatic crop |
| `POST …/align` | `{ crop }`. Look for the face again, only inside this frame |
| `PUT …/skipped` | `{ skipped }`. Leave the photo out, or bring it back |
| `POST …/apply-to-all` | Give all other photos with a face the same head size, position and extra tilt. Returns the batch |
| `GET …/preview` | Small JPEG for display |
| `GET …/output` | The final photo, as a download |

Any change to a crop, size or skipped photo removes the final photo, so `output` always matches the crop.

Photos with fewer pixels than the chosen size are exported only with `enlarge: true`.

## Uploading a file

*Old.*

The body is the raw file. `:key` is a UUID chosen by the client for that file.

| Header | Value |
|---|---|
| `Content-Type` | `application/octet-stream` |
| `Content-Length` | Required; browsers set it |
| `X-Upload-Kind` | `photo` or `archive` |
| `X-File-Name` | URI-encoded name, used for display only |
| `X-Content-SHA256` | SHA-256 in hex. Required for photos |

A processed file returns 200 with its `status`, even if it was refused:

| Status | Meaning |
|---|---|
| `accepted` | `acceptedCount` photos were added and charged |
| `rejected` | See `rejection`. Nothing was charged |
| `extracting` | A ZIP waiting for the image worker |
| `uploading` | Not finished. Retry with the same key, or cancel it |

- **Retries** with the same key are safe: they never charge twice, and the newest attempt replaces older ones.
- **Expired sessions** are not renewed here, nor by the photo files and ZIP download above. On `UNAUTHENTICATED`, call `GET /api/account`, then retry.
- **ZIP results** list refused files in `rejectedFiles`, up to 200.
- **Rate limit:** about 300 uploads and new batches a minute for each user.
- **ZIP size:** at most 100 MB, which is Cloudflare's limit for one request, and never more than the plan allows.
