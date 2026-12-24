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
- Previews and final photos are served only through the API, after checking that the session's user owns them. They have no public address.
- There are no download links that work without a session. Expired and deleted batches stop being served at once, even before their files are gone.
- Face positions are removed as soon as a batch expires or is deleted, and file names once its files are gone.
- The service worker caches only the application's own files. It has no rules for `/api`, and every API response says `no-store`.
- The web app has a strict Content-Security-Policy: only its own scripts, styles and requests, and no embedding in other sites.
- Final photos carry no location, camera or other personal metadata from the original.
- Every batch, photo and upload query includes the session's user ID. Database constraints also stop files from pointing at another user's batch.
- Plan limits and quota are enforced in the database, so parallel uploads and several ZIP files cannot exceed them.
- ZIP files are opened in memory by the image worker. Nothing is written to disk, so paths in the archive have no effect.
- ZIP limits are checked before unpacking: total unpacked size, number of files (2,000) and size of the file list (1 MB). Nested archives are never opened.
- Photos are decoded only by the image worker, only as JPEG, PNG or WebP, and only up to 65 megapixels. The size is checked before decoding.
- Only the face box, eye points, chin, angles and confidence are stored. The model's 478 face points are never stored, and no face data is logged or sent to the browser.
- Face models run locally. No photo or usage data leaves the image worker. Models are pinned by checksum.
- Upload requests are rate limited for each user.
- Account requests are rate limited by IP address and by email. Cloudflare's counters are approximate.
- User IDs come only from the verified session, never from the request.

Known limits:

- A photo already downloaded, or open in a browser tab, is outside the application's control. Open batch pages reload when the batch expires.
- Users cannot delete their whole account yet. An administrator has to do it in Supabase and the database.

- After signing out, a copied access token stays valid until it expires, by default within an hour.
- Uploads are checked by signature and decoded only when the batch is processed, so a broken file is reported then.
- Pillow 13.0.0 has an open advisory (GHSA-rr9w-vmjp-9cg9) in `ImageMath`, reached through TIFF files. This application uses neither. Update when a fix is released.
- `STORAGE_SECRET_ACCESS_KEY` should belong to an R2 token limited to this one bucket. Only the image worker needs it.
- `SUPABASE_SECRET_KEY` has full access to the Supabase project. Keep it in `.env` locally and in Workers secrets in production, never in the web app.

The application detects faces only to position them. It must never identify or match people.
