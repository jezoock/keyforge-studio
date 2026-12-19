import os from 'node:os';
import { defineConfig } from 'vitest/config';

// Leave 1 CPU core free for Vitest's main RPC process while CPU-bound WASM/router tests run.
const maxForks = Math.max(1, Math.min(3, os.cpus().length - 1));

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.spec.ts', 'apps/web/src/**/*.spec.ts'],
    environment: 'jsdom',
    globals: false,
    passWithNoTests: false,
    pool: 'forks',
    poolOptions: {
      forks: {
        maxForks,
      },
    },
  },
});
