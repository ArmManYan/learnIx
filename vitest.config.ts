import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Integration tests share one database and truncate between cases, so they
    // must not run concurrently with each other.
    fileParallelism: false,
    testTimeout: 30_000,
  },
})
