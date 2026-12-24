import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/api/tests/integration/**/*.test.ts'],
    environment: 'node',
    // These tests share one database.
    fileParallelism: false,
  },
});
