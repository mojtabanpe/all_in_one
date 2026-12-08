import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: __dirname,
  test: {
    watch: false,
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.spec.ts'],
  },
});
