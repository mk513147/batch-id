# Storage and retention

**Not implemented.** This records the approved design for Stages 3 and 6.

- Files are stored privately under random keys. File names from users are never used as paths.
- Development uses local storage; production uses Cloudflare R2.
- A batch's expiry is fixed when it is created, from the plan's retention period. Later plan changes do not shorten it.
- Cleanup deletes originals, previews and outputs one object at a time and retries failures.
- A file is shown as deleted only after storage confirms it.
- An R2 lifecycle rule, longer than the longest plan, catches anything cleanup misses.
