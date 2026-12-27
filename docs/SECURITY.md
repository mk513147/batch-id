# Security

## In place

- Originals never leave the user's computer. Faces are found and photos cropped in the browser, and only finished photos are sent.
- Security headers through Helmet, and no caching of API responses.
- Writes are rejected unless they come from the web app's own origin. No CORS headers are sent.
- Error responses contain no internal details. Logs omit query strings and database row values.
- Configuration is validated at startup, defaults to production rules, and never prints secret values.
- `.env`, local photographs, dataset images and model files are excluded from Git.
- The API has no public address of its own. It is reached only through the website.
- In production, the API uses a database role that can change rows but not tables, and nothing outside the `app` schema.

- Sign-in is handled by Supabase Auth. Passwords pass through the API and are never stored or logged.
- Session tokens are in HttpOnly, SameSite=Strict cookies, which are also Secure and `__Host-` in production.
- Only tokens signed with the project's public-key algorithms are accepted.
- Sign-up and password recovery do not reveal whether an address has an account.
- Emailed links and the codes that Google sign-in returns work once, and only in the browser that requested them.
- Accounts created by an administrator get a random password of 80 bits. It is shown once, and never stored or logged. Administrators can replace the password only of these accounts, not of other administrators or of people who signed up themselves.
- Free accounts used in the same browser share one monthly allowance. The browser is recognised by a random ID in an HttpOnly cookie that stays after signing out. The ID says nothing about the device or the person.
- Photos go to a private bucket under random names. Storage names are never sent to clients or logged by the application.
- Files are identified by their content, not by name or browser-supplied type. SVG, HEIC, GIF and programs are refused.
- Storage verifies each photo's checksum while receiving it.
- The API does not trust finished photos: it checks their format, exact pixel size and file size before accepting them.
- Finished photos are served only through the API, after checking that the session's user owns them. They have no public address.
- There are no download links that work without a session. Expired and deleted batches stop being served at once, even before their files are gone.
- Crops are removed as soon as a batch expires or is deleted, and file names once its files are gone.
- The service worker caches only the application's own files. It has no rules for `/api`, and every API response says `no-store`.
- The web app has a strict Content-Security-Policy: only its own scripts, styles and requests, and no embedding in other sites. `wasm-unsafe-eval` allows WebAssembly, which the face models need, but not generated JavaScript. `blob:` images are previews in the tab's memory.
- Final photos carry no location, camera or other personal metadata from the original.
- Administrators are named only from the command line, by someone with access to the database. The API checks the right on every admin request. The admin page shows email addresses, plans and numbers, never photos or file names. Plan changes are logged with both user IDs.
- Every batch and photo query includes the session's user ID. Database constraints also stop files from pointing at another user's batch.
- Plan limits and quota are enforced in the database, so parallel saves cannot exceed them.
- ZIP files are opened in the browser's memory. Paths in the archive have no effect.
- ZIP limits are checked before unpacking: total unpacked size, number of files (2,000) and size of the file list (1 MB). Nested archives are never opened.
- Photos are decoded only in the browser, only as JPEG, PNG or WebP, and only up to 65 megapixels. The size is checked before decoding.
- Face positions stay in the browser tab. They are never sent, stored or logged.
- Face and background models are served from the app's own address and contact no other server. Models are pinned by checksum.
- Saving photos is rate limited for each user.
- Account requests are rate limited by IP address and by email. Cloudflare's counters are approximate.
- User IDs come only from the verified session, never from the request.

- Suspending or deleting a user takes effect with their next request, although their access token would stay valid for up to an hour. Administrators cannot be suspended or deleted, so that none can be locked out.

Known limits:

- A photo already downloaded, or open in a browser tab, is outside the application's control. Open batch pages reload when the batch expires.
- Users cannot delete their whole account themselves. They ask, and an administrator deletes it on the admin page.

- The shared free allowance stops people from simply signing in with another Google account. Someone who clears their cookies or uses a private window, another browser or another computer still gets a new allowance.
- After signing out, a copied access token stays valid until it expires, by default within an hour.
- The browser chooses a photo's fingerprint, so a dishonest user can replace one saved photo with another for free. The plan's limit of photos per batch still holds.
- The browser says whether a photo has a new background. A dishonest user of the Free plan can hide it and exceed that limit, which costs us nothing.
- The API reads the start of a finished file, not the picture. Its owner could store a damaged photo, which only they can open.
- `SUPABASE_SECRET_KEY` has full access to the Supabase project. Keep it in `.env` locally and in Workers secrets in production, never in the web app.

The application detects faces only to position them. It must never identify or match people.
