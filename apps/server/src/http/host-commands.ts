import type { Logger } from 'pino';
import { HostUnavailableError } from '../agent-host/client.ts';

/** For follow-up notices to the host that must not fail the request when the host is down. */
export const ignoreHostDown = async (command: Promise<void>, logger: Logger): Promise<void> => {
  try {
    await command;
  } catch (err) {
    if (!(err instanceof HostUnavailableError)) throw err;
    logger.warn({ err }, 'agent host unavailable; command skipped');
  }
};
