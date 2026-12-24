import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // A project, like the unit tests: Vitest cannot run root-level tests from a folder opened as
        // "d:\" instead of "D:\", which VS Code terminals do on Windows.
        root: 'apps/api',
        test: { name: 'integration', environment: 'node', include: ['tests/integration/**/*.test.ts'] },
      },
    ],
    // These tests share one database.
    fileParallelism: false,
  },
});
