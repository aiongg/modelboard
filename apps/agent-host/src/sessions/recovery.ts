import type { Repositories } from '@modelboard/core';
import type { AgentId } from '@modelboard/shared';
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
  const marks = await repos.marks.listByAgents(stuck.map((a) => a.id));
  for (const agent of stuck) {
    for (const mark of marks.get(agent.id) ?? []) {
      if (mark.kind !== 'permission_request' || mark.data['decision'] !== 'pending') continue;
      await records.updateMark(agent.id, {
        ...(mark.data as Omit<PermissionMark, 'id' | 'kind'>),
        id: mark.id,
        kind: 'permission_request',
        decision: 'denied',
      });
    }
    await records.setStatus(agent.id, 'idle');
    await records.notice(agent.id, notice);
  }
  return stuck.length;
};
