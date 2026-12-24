# Security

## In place

- Security headers through Helmet, and no caching of API responses.
- Writes are rejected unless they come from the web app's own origin. No CORS headers are sent.
- Error responses contain no internal details. Logs omit query strings and database row values.
- Configuration is validated at startup, defaults to production rules, and never prints secret values.
- `.env`, local photographs, dataset images and model files are excluded from Git.
- The Workers configuration has no public URL enabled.

- Sign-in is handled by Supabase Auth. Passwords pass through the API and are never stored or logged.
- Session tokens are in HttpOnly, SameSite=Strict cookies, which are also Secure and `__Host-` in production.
- Only tokens signed with the project's public-key algorithms are accepted.
- Sign-up and password recovery do not reveal whether an address has an account.
- Emailed links work once, and only in the browser that requested them.
- Photos go to a private bucket under random names. Storage names are never sent to clients or logged by the application.
- Files are identified by their content, not by name or browser-supplied type. SVG, HEIC, GIF and programs are refused.
- Storage verifies each photo's checksum while receiving it.
- Every batch and upload query includes the session's user ID. Database constraints also stop files from pointing at another user's batch.
- Plan limits and quota are enforced in the database, so parallel uploads and several ZIP files cannot exceed them.
- ZIP files are opened in memory by the image worker. Nothing is written to disk, so paths in the archive have no effect.
- ZIP limits are checked before unpacking: total unpacked size, number of files (2,000) and size of the file list (1 MB). Nested archives are never opened.
- Upload requests are rate limited for each user.
- Account requests are rate limited by IP address and by email. Cloudflare's counters are approximate.
- User IDs come only from the verified session, never from the request.

Known limits:

- After signing out, a copied access token stays valid until it expires, by default within an hour.
- Uploads are checked by signature, not decoded, until Stage 4. A file can start like a JPEG and still be broken.
- `STORAGE_SECRET_ACCESS_KEY` should belong to an R2 token limited to this one bucket. Only the image worker needs it.
- `SUPABASE_SECRET_KEY` has full access to the Supabase project. Keep it in `.env` locally and in Workers secrets in production, never in the web app.

## Planned

| Stage | Control |
|---|---|
| 4 | Decoding limits; keep only the face box and eye points, deleted with the batch |
| 6 | Private previews and downloads, deletion of expired batches |

The application detects faces only to position them. It must never identify or match people.
