import type { Repositories } from '@modelboard/core';
import type { AgentId } from '@modelboard/shared';
import type { AgentRecords } from './agent-records.ts';

/** Statuses that mean a turn was under way. */
const MID_TURN = ['running', 'queued', 'awaiting_permission'] as const;

export interface RecoverScope {
  /** Agents that still have a live worker. */
  skip?: ReadonlySet<AgentId>;
  /** Only this agent. */
  only?: AgentId;
}

/**
 * Agents left mid-turn by a process that is gone go back to idle: their open permission requests
 * are denied and `notice` explains why. Returns how many agents were reset.
 */
export const recoverAgents = async (
  repos: Repositories,
  records: AgentRecords,
  notice: string,
  scope: RecoverScope = {},
): Promise<number> => {
  const stuck = (await repos.agents.listByStatus(MID_TURN)).filter(
    (a) => !scope.skip?.has(a.id) && (scope.only === undefined || a.id === scope.only),
  );
  for (const agent of stuck) {
    for (const entry of await repos.entries.listPendingPermissions(agent.id)) {
      if (entry.kind !== 'permission_request') continue;
      await records.appendEntry(agent.id, {
        id: entry.id,
        kind: entry.kind,
        requestId: entry.requestId,
        toolName: entry.toolName,
        input: entry.input,
        title: entry.title,
        reason: entry.reason,
        decision: 'denied',
      });
    }
    await records.setStatus(agent.id, 'idle');
    await records.notice(agent.id, notice);
  }
  return stuck.length;
};
