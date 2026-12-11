import type { Migration } from 'kysely/migration';
import * as initial from './0001_initial.ts';
import * as workspacesAgents from './0002_workspaces_agents.ts';

/** Static record: the production build is bundled, so migrations cannot be read from disk. */
export const migrations: Record<string, Migration> = {
  '0001_initial': initial,
  '0002_workspaces_agents': workspacesAgents,
};
