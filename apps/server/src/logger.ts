import { pino } from 'pino';
import type { Logger } from 'pino';
import type { Config } from './config.ts';

export const createLogger = (config: Pick<Config, 'logLevel' | 'nodeEnv'>): Logger =>
  pino({
    level: config.logLevel,
    // Request logs carry headers; sessions and machine tokens stay out of them.
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    ...(config.nodeEnv !== 'production' && { transport: { target: 'pino-pretty' } }),
  });
