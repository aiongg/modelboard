/// <reference types="vitest/config" />
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  // Tests that mount a component need Svelte's browser build; Vitest picks the server one.
  ...(process.env['VITEST'] && { resolve: { conditions: ['browser'] } }),
  server: {
    host: '127.0.0.1',
    port: 8520,
    strictPort: true,
    // DEV_ALLOWED_HOSTS: comma-separated hosts a reverse proxy serves the dev server on.
    allowedHosts: ['.ts.net', ...(process.env['DEV_ALLOWED_HOSTS']?.split(',') ?? [])],
    // API_TARGET points a second dev server at another api, e.g. a throwaway one for screenshots.
    proxy: { '/api': process.env['API_TARGET'] ?? 'http://127.0.0.1:8521' },
  },
  test: {
    name: 'web',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
