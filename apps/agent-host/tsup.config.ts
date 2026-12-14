import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    main: 'src/main.ts',
    worker: 'src/worker/main.ts',
    'fork-session': 'src/sessions/fork-session.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  noExternal: ['@modelboard/shared', '@modelboard/core'],
  external: ['@anthropic-ai/claude-agent-sdk', 'better-sqlite3', 'pg'],
  sourcemap: true,
  clean: true,
});
