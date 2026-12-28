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
| `EMAIL_DISABLED` | 403 |
| `ADMIN_ONLY`, `NOT_MANAGED`, `USER_PROTECTED`, `ACCOUNT_SUSPENDED` | 403 |
| `ACCOUNT_EXISTS` | 409 |
| `PLAN_NOT_AVAILABLE` | 403, or 400 when an administrator names an unknown plan |
| `BATCH_CLOSED`, `BATCH_NOT_READY`, `BATCH_LIMIT`, `MONTH_LIMIT`, `BACKGROUND_LIMIT` | 409 |
| `INVALID_PHOTO` | 400 |
| `RATE_LIMITED` | 429 |
| `NOT_FOUND` | 404 |
| `PAYLOAD_TOO_LARGE` | 413 |
| `INTERNAL_ERROR` | 500 |
| `SERVICE_UNAVAILABLE` | 503 |

Requests other than GET, HEAD and OPTIONS must send an `Origin` header equal to `WEB_ORIGIN`. Browsers do this automatically.

## Endpoints

Photos are prepared in the browser, which saves finished ones in an `open` batch.

| Endpoint | Purpose |
|---|---|
| `GET /api/health/live` | The API is running |
| `GET /api/health/ready` | The API can reach the database; otherwise 503 |
| `GET /api/plans` | Available plans, with their limits and prices |
| `GET /api/account` | Email, plan, this month's usage, whether the user is an administrator and whether they have a password. `usage.usedByOthers` counts photos that other accounts took from the free allowance shared in this browser. `usage.backgrounds` counts photos with a new background, including theirs. Requires a session |
| `PUT /api/account/plan` | Choose a self-service plan: `{ planId }`. Requires a session |
| `GET /api/auth/options` | What the sign-in pages can offer: `{ emailEnabled, contactUrl }` |
| `POST /api/auth/google` | Returns `{ url }`, the address of Google's sign-in page for the browser to open |
| `POST /api/auth/sign-up` | `{ email, password }`. Answers `email_sent` even if the account exists |
| `POST /api/auth/sign-in` | `{ email, password }` |
| `POST /api/auth/sign-out` | Always clears this browser's session |
| `POST /api/auth/recover` | `{ email }`. Answers `email_sent` even if there is no account |
| `POST /api/auth/link` | `{ flow, code }` from an emailed link or from Google; `flow` is `signup`, `recovery` or `google` |
| `POST /api/auth/password` | `{ password }`. Requires a session |
| `GET /api/presets` | Photo sizes the user can choose. All `/api/presets` endpoints require a session |
| `POST /api/presets` | `{ name, width, height, dpi, eyeLine, headHeight }`, in pixels and fractions of the height. Adds a size only this user can see, up to 20 |
| `DELETE /api/presets/:id` | Removes one of the user's own sizes. Batches that use it keep it |
| `POST /api/batches` | `{ requestKey }`, a UUID. Repeating it returns the same batch |
| `GET /api/batches` | Batch history, newest first, 20 at a time. Pass `next` as `?before=` for older ones |
| `GET /api/batches/:id` | The batch, its photo size and its photos. Poll it while it is `deleting` |
| `PUT /api/batches/:id/size` | `{ presetId }`. Sets the photo size, which must happen before saving. Finished photos of another size are removed |
| `PUT /api/batches/:id/photos/:fingerprint` | Save a finished photo. See below |
| `GET /api/batches/:id/photos/:photoId/output` | A finished photo, as a download |
| `DELETE /api/batches/:id/photos/:photoId/output` | Take a finished photo out of the batch. Returns the photo |
| `GET /api/batches/:id/download` | All finished photos as one ZIP file |
| `DELETE /api/batches/:id` | Delete the batch and all its files. Returns the batch, whose status is described below |
| `GET /api/admin/overview` | Numbers of users, photos, open batches and stored files |
| `GET /api/admin/users` | Users with their plan and usage, newest first, 20 at a time. `?search=` finds part of an email address. Pass `next` as `?before=` for older ones |
| `POST /api/admin/users` | `{ email, planId }`. Creates an account that signs in with a password. Returns `{ user, password }`, the only time the password is shown |
| `POST /api/admin/users/:id/password` | Gives an account created by an administrator a new password. Returns `{ user, password }`. Refuses all other accounts with `NOT_MANAGED` |
| `PUT /api/admin/users/:id/suspension` | `{ suspended }`. A suspended user gets `ACCOUNT_SUSPENDED` for every request that needs a session. Returns the user |
| `DELETE /api/admin/users/:id` | Deletes the sign-in, the photos and then everything else. Returns `{ id }`. Administrators are refused with `USER_PROTECTED` here and for suspension |
| `PUT /api/admin/users/:id/plan` | `{ planId }`. Assigns any plan. Returns the user |
| `PUT /api/admin/users/:id/payment` | `{ paidUntil }`, a date like `2027-12-31`, or null for not paid. After that day (UTC), the user moves to the default plan. With null, the plan has no end. Returns the user |

All `/api/admin` endpoints require the session of an administrator and answer others with `ADMIN_ONLY`. All `/api/batches` endpoints require a session. Another user's batch is reported as `NOT_FOUND`.

While `EMAIL_ENABLED` is `off`, `sign-up` and `recover` answer `EMAIL_DISABLED`.

Sessions are HttpOnly cookies. Except for sign-out, `/api/auth` requests are limited to about 20 a minute per IP address and per email. The input and output schemas are in `packages/contracts`.

## Batch status

| Status | Meaning |
|---|---|
| `open` | Accepts finished photos until it expires |
| `deleting` | Expired or deleted by the user. Nothing in it can be opened any more, but not all files are gone yet |
| `deleted` | Storage has confirmed the deletion of every file. `deletedAt` says when |

## Saving a finished photo

`PUT /api/batches/:id/photos/:fingerprint` with the raw file as the body. The fingerprint is the SHA-256 of the **original**, in hex. The original itself is never sent. Returns the photo.

| Header | Value |
|---|---|
| `Content-Type` | `application/octet-stream` |
| `X-Content-SHA256` | SHA-256 of the finished file, in hex |
| `X-Photo-Details` | URI-encoded JSON: `{ name, presetId, format, crc32, size, crop, flags, background }`. `background` is null for the original one, or `{ colour, improved }`, with a colour like `#ffffff` or `transparent` (only PNG). `crc32` is of the finished file, `size` of the original |

- **Checks:** the file must really have the format and the exact pixel size of the batch's photo size, and the plan must allow it. Otherwise nothing is stored or charged.
- **Counting:** a photo counts towards the month when it is first saved. Saving the same fingerprint again in the same batch replaces it and is free.
- **Retries** are safe. `INVALID_PHOTO` means the file is wrong and a retry will not help. `BATCH_NOT_READY` means the size was changed elsewhere: load the batch and set the size again.
- **Expired sessions** are not renewed here, nor by the two downloads. On `UNAUTHENTICATED`, call `GET /api/account`, then retry.
- **Rate limit:** about 300 saved photos, new batches, size changes and ZIP downloads a minute for each user.

## Photos in a batch

| Field | Meaning |
|---|---|
| `status` | `ready`, or `skipped` when its finished photo was taken out of the batch |
| `fingerprint` | SHA-256 of the original. The web app uses it to recognise the photo when it is chosen again |
| `crop` | `{ centreX, centreY, width, height, angle }`, in pixels of the original. The API keeps it inside the photo. Null after the size of the batch has changed |
| `output` | `{ format, bytes }` of the finished photo, or null |
| `background` | `{ colour, improved }`, or null for the original one. `improved`: cut out with the large model |
| `flags` | `no_face`, `multiple_faces`, `low_confidence`, `blurry`, `low_resolution`, `excessive_tilt`, `turned_away`, `tight_framing` and `unclear_background` |

`low_resolution` is calculated from the crop. The other flags come from the browser and describe the original.
