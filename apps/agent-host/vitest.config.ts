import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'agent-host', environment: 'node' },
});
