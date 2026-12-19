import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    main: 'src/main.ts',
    // scripts/deploy-local.sh runs this before it restarts anything.
    'migration-check': 'src/migration-check.ts',
    // SqliteTranscriptIndex starts this worker from next to the bundle.
    'history-index-worker': '../../packages/core/src/infrastructure/history/index-worker.ts',
    // bin/modelboard-history runs this: update, stats and search of the history index.
    'history-cli': '../../packages/core/src/infrastructure/history/history-cli.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node24',
  noExternal: ['@modelboard/shared', '@modelboard/core'],
  sourcemap: true,
  clean: true,
});
