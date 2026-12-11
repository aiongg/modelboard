import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

const repoRoot = resolve(import.meta.dirname, '../../..');

/** Empty strings (e.g. `STATIC_DIR=` in an env file) count as unset. */
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8521),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_PATH: optionalString,
  STATIC_DIR: optionalString,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});

export interface Config {
  port: number;
  host: string;
  databasePath: string;
  staticDir: string | undefined;
  logLevel: string;
  nodeEnv: 'development' | 'production' | 'test';
}

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const databasePath = e.DATABASE_PATH
    ? resolve(e.DATABASE_PATH)
    : resolve(repoRoot, 'data/modelboard.sqlite');
  mkdirSync(dirname(databasePath), { recursive: true });
  return {
    port: e.PORT,
    host: e.HOST,
    databasePath,
    staticDir: e.STATIC_DIR ? resolve(e.STATIC_DIR) : undefined,
    logLevel: e.LOG_LEVEL,
    nodeEnv: e.NODE_ENV,
  };
};
