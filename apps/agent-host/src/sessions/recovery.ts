import type { Repositories } from '@modelboard/core';
import type { Agent, AgentId } from '@modelboard/shared';
import type { AgentRecords, MarkContent } from './agent-records.ts';

type PermissionMark = Extract<MarkContent, { kind: 'permission_request' }>;

/** Statuses that mean a turn was under way. */
const MID_TURN = ['running', 'queued', 'awaiting_permission'] as const;

export interface RecoverScope {
  /** Agents that still have a live worker. */
  skip?: ReadonlySet<AgentId>;
  /** Only this agent. */
  only?: AgentId;
}

export interface RecoveredAgent {
  agent: Agent;
  /** Ids of the permission requests that were waiting and are now denied. */
  deniedRequests: string[];
}

/**
 * Agents left mid-turn by a process that is gone go back to idle: their open permission requests
 * are denied and `notice` explains why. Returns the agents that were reset.
 */
export const recoverAgents = async (
  repos: Repositories,
  records: AgentRecords,
  notice: string,
  scope: RecoverScope = {},
): Promise<RecoveredAgent[]> => {
  const stuck = (await repos.agents.listByStatus(MID_TURN)).filter(
    (a) => !scope.skip?.has(a.id) && (scope.only === undefined || a.id === scope.only),
  );
  const marks = await repos.marks.listByAgents(stuck.map((a) => a.id));
  const recovered: RecoveredAgent[] = [];
  for (const agent of stuck) {
    const deniedRequests: string[] = [];
    for (const mark of marks.get(agent.id) ?? []) {
      if (mark.kind !== 'permission_request' || mark.data['decision'] !== 'pending') continue;
      await records.updateMark(agent.id, {
        ...(mark.data as Omit<PermissionMark, 'id' | 'kind'>),
        id: mark.id,
        kind: 'permission_request',
        decision: 'denied',
      });
      deniedRequests.push(mark.id);
    }
    await records.setStatus(agent.id, 'idle');
    await records.notice(agent.id, notice);
    recovered.push({ agent, deniedRequests });
  }
  return recovered;
};
