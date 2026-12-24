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
- Account requests are rate limited by IP address and by email. Cloudflare's counters are approximate.
- User IDs come only from the verified session, never from the request.

Known limits:

- After signing out, a copied access token stays valid until it expires, by default within an hour.
- `SUPABASE_SECRET_KEY` has full access to the Supabase project. Keep it in `.env` locally and in Workers secrets in production, never in the web app.

## Planned

| Stage | Control |
|---|---|
| 3 | File signature checks, size and count limits, ZIP bomb and path traversal protection |
| 4 | Decoding limits; keep only the face box and eye points, deleted with the batch |
| 6 | Private storage, short-lived downloads, confirmed deletion |

The application detects faces only to position them. It must never identify or match people.
