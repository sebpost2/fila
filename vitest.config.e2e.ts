import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // The first run pulls the PostgreSQL image.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});
