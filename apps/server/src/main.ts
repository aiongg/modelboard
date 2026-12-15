import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { currentRelease, runsAsInstalledService } from './release.ts';
import { startServer } from './start.ts';
import type { ServerInstance } from './start.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;
/**
 * The exit code of a restart after a switch of mode. Not 0: launchd (`KeepAlive` with
 * `SuccessfulExit` false) and systemd (`Restart=on-failure`) start the API again only after a
 * failed exit.
 */
const RESTART_EXIT_CODE = 75;

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);
  let server: ServerInstance | null = null;
  let shuttingDown = false;
  const shutdown = (signal: string, code = 0): void => {
    if (shuttingDown || !server) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const timer = setTimeout(() => {
      logger.error('shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    void server.stop().then(
      () => {
        process.exit(code);
      },
      (err: unknown) => {
        logger.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  server = await startServer(config, {
    logger,
    // Only an installed service is started again after it exits.
    ...(runsAsInstalledService(currentRelease()) && {
      restart: () => {
        shutdown('restart', RESTART_EXIT_CODE);
      },
    }),
  });
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
};

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
