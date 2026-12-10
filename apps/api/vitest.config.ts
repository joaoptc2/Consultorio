import { defineConfig } from 'vitest/config';

/**
 * API tests run against a real Postgres (DATABASE_URL_TEST). The global setup recreates the schema
 * and applies all migrations once per run; `src/test/setup.ts` truncates every table before each
 * test. Files run one at a time (shared database).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    fileParallelism: false,
    globalSetup: ['./src/test/global-setup.ts'],
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
