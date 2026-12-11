/// <reference types="vitest/config" />
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  server: {
    host: '127.0.0.1',
    port: 8520,
    strictPort: true,
    allowedHosts: ['.example.com', '.ts.net'],
    // API_TARGET points a second dev server at another api, e.g. a throwaway one for screenshots.
    proxy: { '/api': process.env['API_TARGET'] ?? 'http://127.0.0.1:8521' },
  },
  test: {
    name: 'web',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
