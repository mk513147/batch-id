# Testing

| Suite | Command | Needs |
|---|---|---|
| API, contracts and web unit tests | `npm test` | Nothing |
| Integration tests | `npm run test:integration` | `TEST_DATABASE_URL` |
| Image worker | `npm run worker:test` | `npm run worker:setup` |
| Image worker with a database | `npm run worker:test:integration` | `npm run worker:setup`, `TEST_DATABASE_URL` |

Apply migrations to the test database first by running `npm run db:migrate` with `DATABASE_URL` set to the test URL.

Sign-in tests use a stand-in for Supabase (`apps/api/tests/support/fake-supabase.ts`) written from its API reference. They prove how this application behaves, not how Supabase behaves, so check sign-up, sign-in and password reset by hand against a real project before release.

Integration tests fail, rather than skip, when `TEST_DATABASE_URL` is missing, and refuse any database whose name does not end in `_test`.

Run the two database suites one after the other. They share the test database and its job queue.

Unit tests run in Node.js, not the Workers runtime. After changing `apps/api/src/worker.ts` or API dependencies, also run `npm run dev:api` and upload a photo: streaming into storage is only exercised there.

Not present yet: end-to-end browser tests (`tests/e2e`) and computer vision tests with the dataset (`tests/fixtures`).
