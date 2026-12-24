# Development guide

## Database setup

Create a role and two databases on your local PostgreSQL. On Windows, `psql` is in `C:\Program Files\PostgreSQL\18\bin`. Connect as the `postgres` user and run:

```sql
CREATE ROLE batchid LOGIN PASSWORD 'choose-a-password';
CREATE DATABASE batchid_dev OWNER batchid;
CREATE DATABASE batchid_test OWNER batchid;
```

Copy `.env.example` to `.env` and set the same password in both URLs. Percent-encode special characters in the password. The local Workers runtime rejects a URL without a password.

## Supabase setup

Supabase provides sign-in. The application's own tables can stay in your local PostgreSQL.

1. Create a free project at [supabase.com](https://supabase.com).
2. **Project Settings > API Keys:** copy the project URL and a secret key (`sb_secret_...`) into `.env`.
3. **JWT signing keys:** the current key must be asymmetric (ES256). The API rejects tokens signed with the legacy shared secret.
4. **Authentication > URL Configuration:** set the Site URL to `http://localhost:5173`, and add `http://localhost:5173/auth/confirm` and `http://localhost:5173/auth/reset` as redirect URLs.
5. **Authentication > Email:** keep "Confirm email" on, and set the minimum password length to 8.
6. **Data API:** turn it off. This application does not use it.
7. **Rate limits:** enable [IP address forwarding](https://supabase.com/docs/guides/auth/rate-limits). Without it, all users share one limit.

Supabase's built-in emails go only to members of your project, 2 an hour, so sign up with your own address. Real users need an email (SMTP) provider. Dashboard labels may differ slightly.

## Storage setup

None. `npm run dev:api` simulates the private bucket, and the `STORAGE_` values in `.env.example` already match it. Start the API before the image worker.

## Running everything

Use three terminals: `npm run dev:api`, `npm run dev:web` and `npm run worker:run`. Without the image worker, ZIP files stay at "Opening ZIP file…", photos stay at "Processing…", and nothing is deleted.

The service worker exists only in the built app. To try installing or offline use, run `npm run build`, set `WEB_ORIGIN=http://localhost:3001` in `.env`, start the API and open that address.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev:api` | API in the local Workers runtime, port 3001 |
| `npm run dev:web` | Web app, port 5173, forwarding `/api` to the API |
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run build` | Type-check, then bundle the API and web app without deploying |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against `TEST_DATABASE_URL` |
| `npm run test:e2e` | End-to-end tests of the built application in Chrome or Edge |
| `node scripts/make-icons.mjs` | Draw the app icons again after changing `icon.svg` |
| `npm run db:new -- <name>` | Create an SQL migration |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |
| `npm run db:rollback` | Undo the last migration. This deletes its tables and their data |
| `npm run admin:set-plan -- <email> <plan>` | Assign a plan to a user who has signed in at least once |
| `npm run worker:setup` | Create the Python environment and download the face models (5 MB), checking their checksums |
| `npm run worker:run` | Image worker: extracts ZIP files, analyses photos and cleans up |
| `npm run worker:check` | Check the image worker's configuration, face models, database and storage connections |
| `npm run worker:test` | Image worker tests |
| `npm run worker:test:integration` | Image worker tests against `TEST_DATABASE_URL` |
| `npm run dataset:download` | Download the test photos for the accuracy tests (about 40 MB) |
| `npm run worker:test:accuracy` | Measure face detection and cropping on the test photos |

"Worker" in command names means the Python image worker, not Cloudflare Workers.

## Conventions

- **Files:** `kebab-case.ts`, `PascalCase.tsx` for components, `snake_case.py`.
- **API features** live in `apps/api/src/modules/<feature>`, web features in `apps/web/src/features/<feature>`.
- **Input:** parse everything untrusted with `parseInput` and use only its return value.
- **Errors:** throw `AppError` for anything the client should see. Everything else becomes a generic 500.
- **Logging:** use the logger, never `console`. Never log image content, landmarks, file names, email addresses or tokens.
- **Dependencies:** pin exact versions and record new ones in `DEPENDENCY_LICENSES.md`.
- **API code** must not hold connections or request data in module scope.
