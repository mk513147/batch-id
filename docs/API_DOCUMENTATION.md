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
| `BATCH_CLOSED` | 409 |
| `RATE_LIMITED` | 429 |
| `NOT_FOUND` | 404 |
| `PAYLOAD_TOO_LARGE` | 413 |
| `INTERNAL_ERROR` | 500 |
| `SERVICE_UNAVAILABLE` | 503 |

Requests other than GET, HEAD and OPTIONS must send an `Origin` header equal to `WEB_ORIGIN`. Browsers do this automatically.

## Endpoints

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

| `POST /api/batches` | `{ requestKey }`, a UUID. Repeating it returns the same batch |
| `GET /api/batches/:id` | The batch and its uploads. Poll it while an upload is `extracting` |
| `PUT /api/batches/:id/uploads/:key` | Upload one photo or ZIP. See below |
| `DELETE /api/batches/:id/uploads/:key` | Cancel an unfinished upload. Finished uploads are returned unchanged |

All `/api/batches` endpoints require a session. Another user's batch is reported as `NOT_FOUND`.

Sessions are HttpOnly cookies. Except for sign-out, `/api/auth` requests are limited to about 20 a minute per IP address and per email. The input and output schemas are in `packages/contracts`.

## Uploading a file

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
- **Expired sessions** are not renewed here. On `UNAUTHENTICATED`, call `GET /api/account`, then retry.
- **ZIP results** list refused files in `rejectedFiles`, up to 200.
- **Rate limit:** about 300 uploads and new batches a minute for each user.
- **ZIP size:** at most 100 MB, which is Cloudflare's limit for one request, and never more than the plan allows.
