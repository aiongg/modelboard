import type { Migration } from 'kysely/migration';
import * as initial from './0001_initial.ts';
import * as workspacesAgents from './0002_workspaces_agents.ts';
import * as windowAgentId from './0003_window_agent_id.ts';
import * as agentTurnStarted from './0004_agent_turn_started.ts';
import * as agentHandoff from './0005_agent_handoff.ts';

/** Static record: the production build is bundled, so migrations cannot be read from disk. */
export const migrations: Record<string, Migration> = {
  '0001_initial': initial,
  '0002_workspaces_agents': workspacesAgents,
  '0003_window_agent_id': windowAgentId,
  '0004_agent_turn_started': agentTurnStarted,
  '0005_agent_handoff': agentHandoff,
};
