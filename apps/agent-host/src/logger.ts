import { pino } from 'pino';
import type { Logger } from 'pino';
import type { Config } from './config.ts';

export const createLogger = (config: Pick<Config, 'logLevel' | 'nodeEnv'>): Logger =>
  pino({
    level: config.logLevel,
    ...(config.nodeEnv !== 'production' && { transport: { target: 'pino-pretty' } }),
  });
