import type { Migration } from 'kysely/migration';
import * as initial from './0001_initial.ts';

/** Static record: the production build is bundled, so migrations cannot be read from disk. */
export const migrations: Record<string, Migration> = {
  '0001_initial': initial,
};
