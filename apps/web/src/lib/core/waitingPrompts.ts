import { waitsOnOwner } from '@modelboard/shared';
import type { AgentId, Ask, FeedAgent, Task, TaskId } from '@modelboard/shared';

/** A prompt a sub-task's session waits on: an open ask, and the task it is on. */
export interface WaitingPrompt {
  readonly ask: Ask;
  readonly task: Task;
  readonly sessionId: AgentId;
}

/** Deeper than any real tree: stops a walk should a loop get into the parents. */
const DEPTH_MAX = 1_000;

/** The open tasks above `task`, nearest first; a closed one ends the walk. */
const tasksAbove = (task: Task, open: ReadonlyMap<TaskId, Task>): TaskId[] => {
  const above: TaskId[] = [];
  let up = task.parentId;
  while (up !== null && above.length < DEPTH_MAX) {
    const parent = open.get(up);
    if (!parent) break;
    above.push(up);
    up = parent.parentId;
  }
  return above;
};

/**
 * The permission requests and questions that wait on the owner in open sub-tasks of `taskId`, at
 * any depth, oldest first. An ask can stay open after its call is gone, so one shows only while
 * its session waits.
 */
export const waitingBelow = (
  taskId: TaskId,
  open: ReadonlyMap<TaskId, Task>,
  asks: Iterable<Ask>,
  agentOf: (id: AgentId) => Pick<FeedAgent, 'status' | 'waitingPrompts'> | undefined,
): WaitingPrompt[] => {
  const waiting: WaitingPrompt[] = [];
  for (const ask of asks) {
    const { sessionId } = ask;
    if (ask.answer !== null || sessionId === null) continue;
    if (ask.kind !== 'approval' && ask.kind !== 'question') continue;
    const session = agentOf(sessionId);
    if (!session || !waitsOnOwner(session)) continue;
    const task = open.get(ask.taskId);
    if (task && tasksAbove(task, open).includes(taskId)) waiting.push({ ask, task, sessionId });
  }
  return waiting.sort(
    (a, b) => a.ask.createdAt.localeCompare(b.ask.createdAt) || a.ask.id.localeCompare(b.ask.id),
  );
};

/** The open tasks with a session that waits on the owner in an open sub-task, at any depth. */
export const tasksWaitingBelow = (
  open: ReadonlyMap<TaskId, Task>,
  agents: Iterable<Pick<FeedAgent, 'taskId' | 'status' | 'waitingPrompts'>>,
): ReadonlySet<TaskId> => {
  const above = new Set<TaskId>();
  for (const agent of agents) {
    if (!waitsOnOwner(agent) || agent.taskId === null) continue;
    const task = open.get(agent.taskId);
    if (task) for (const id of tasksAbove(task, open)) above.add(id);
  }
  return above;
};
