import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.spec.ts', 'apps/web/src/**/*.spec.ts'],
    environment: 'jsdom',
    globals: false,
    passWithNoTests: false,
  },
});
