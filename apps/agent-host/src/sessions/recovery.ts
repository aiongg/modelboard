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
  /** Leave agents of runner-mode machines alone: their machine's host recovers them. */
  localOnly?: boolean;
}

export interface RecoveredAgent {
  agent: Agent;
  /** Ids of the permission requests that were waiting and are now denied. */
  deniedRequests: string[];
}

/**
 * Agents left mid-turn, or with prompts waiting on the owner, by a process that is gone go back to
 * idle: their open permission requests are denied and `notice` explains why. Returns the agents
 * that were reset. Background jobs of such a process are gone too, so their counts go back to 0
 * without a notice.
 */
export const recoverAgents = async (
  repos: Repositories,
  records: AgentRecords,
  notice: string,
  scope: RecoverScope = {},
): Promise<RecoveredAgent[]> => {
  const inScope = (a: Agent): boolean =>
    !scope.skip?.has(a.id) && (scope.only === undefined || a.id === scope.only);
  const [midTurnAll, inBackgroundAll, waitingAll] = await Promise.all([
    repos.agents.listByStatus(MID_TURN),
    repos.agents.listInBackground(),
    repos.agents.listWithWaitingPrompts(),
  ]);
  const owners = scope.localOnly
    ? await repos.agents.machineOf(
        [...midTurnAll, ...inBackgroundAll, ...waitingAll].map((a) => a.id),
      )
    : new Map<AgentId, string | null>();
  const local = (a: Agent): boolean => (owners.get(a.id) ?? null) === null;
  const interrupted = new Map([...midTurnAll, ...waitingAll].map((a) => [a.id, a]));
  const inBackground = inBackgroundAll.filter(local);
  for (const agent of inBackground.filter(inScope)) {
    await records.updateRuntime(agent.id, () => ({ backgroundJobs: 0, backgroundTasks: [] }));
  }
  const stuck = [...interrupted.values()].filter(local).filter(inScope);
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
    await records.updateRuntime(agent.id, () => ({ status: 'idle', waitingPrompts: 0 }));
    await records.notice(agent.id, notice);
    recovered.push({ agent, deniedRequests });
  }
  return recovered;
};
