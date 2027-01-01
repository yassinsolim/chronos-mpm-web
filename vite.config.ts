import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the same build works at a domain root and under /chronos-mpm-web/.
  base: './',
  build: { target: 'es2022' },
  test: { include: ['src/__tests__/**/*.test.ts'], testTimeout: 60_000 },
});
