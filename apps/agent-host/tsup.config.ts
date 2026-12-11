import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node24',
  noExternal: ['@modelboard/shared', '@modelboard/core'],
  external: ['@anthropic-ai/claude-agent-sdk', 'better-sqlite3'],
  sourcemap: true,
  clean: true,
});
