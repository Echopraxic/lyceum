import { defineConfig } from 'vitest/config';

// Run tests through `npm test` (scripts/vitest.mjs), which fixes the Windows
// drive-letter casing problem described there.
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts'],
    // The module cache went stale after `npm install` and failed every suite on the next run.
    // The suite is fast, so it is off.
    fsModuleCache: false,
  },
});
