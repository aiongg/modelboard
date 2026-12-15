import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { startAgentHost } from './start.ts';

/** Below the unit's TimeoutStopSec, so a stuck shutdown still exits on its own. */
const SHUTDOWN_TIMEOUT_MS = 25_000;
/**
 * The exit code of a restart the API asked for. Not 0: launchd (`KeepAlive` with
 * `SuccessfulExit` false) and systemd (`Restart=on-failure`) start the host again only after a
 * failed exit.
 */
const RESTART_EXIT_CODE = 75;

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);
  const host = await startAgentHost(config, {
    logger,
    onRestart: () => {
      process.exit(RESTART_EXIT_CODE);
    },
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down; agent workers keep running');
    const timer = setTimeout(() => {
      logger.error('shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    void host.stop().then(
      () => {
        process.exit(0);
      },
      (err: unknown) => {
        logger.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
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
