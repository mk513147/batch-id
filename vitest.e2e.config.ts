import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        root: 'tests/e2e',
        // Each test continues where the one before stopped, so the first failure ends the run.
        test: { name: 'e2e', environment: 'node', include: ['*.test.ts'], testTimeout: 60_000, hookTimeout: 90_000, bail: 1 },
      },
    ],
  },
});
