import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './', // relative URLs, so the build works from any path
  worker: { format: 'es' },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
