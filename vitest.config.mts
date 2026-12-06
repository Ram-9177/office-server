import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Before any test: the test database is emptied, migrated from zero and seeded (tests/setup/global-db.ts).
    globalSetup: ['tests/setup/global-db.ts'],
    // Every test file reads this machine's .env, as the server does.
    setupFiles: ['tests/setup/env.ts'],
    // The tests share one real database, and some of them reset it: one file at a time.
    fileParallelism: false,
  },
});
