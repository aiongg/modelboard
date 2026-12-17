import { taskKey } from '@modelboard/shared';
import { STOP_FEEDBACK_PREFIX } from '../runtime/agent-runtime.ts';
import type { AgentId } from '@modelboard/shared';
import type { Repositories } from '@modelboard/core';
import type { Logger } from 'pino';

/**
 * The key of the agent's task when it is a sub-task still open with no ask open, no open
 * sub-task of its own and not in review; null otherwise, and when it cannot be read.
 */
export const openSubtaskKey = async (
  repos: Repositories,
  logger: Logger,
  agentId: AgentId,
): Promise<string | null> => {
  try {
    const taskId = (await repos.agents.findById(agentId))?.taskId ?? null;
    const task = taskId === null ? undefined : await repos.tasks.findById(taskId);
    if (task?.lifecycle !== 'open' || (task.requesterId ?? task.parentId) === null) return null;
    if (task.review) return null;
    const [asks, children, project] = await Promise.all([
      repos.asks.listByTasks([task.id], true),
      repos.tasks.listChildren([task.id]),
      repos.projects.findById(task.projectId),
    ]);
    // A task waiting on its own sub-tasks hears when they close.
    if (asks.length > 0 || children.some((c) => c.lifecycle === 'open')) return null;
    return taskKey(project?.taskKey ?? '?', task);
  } catch (err) {
    logger.warn({ err, agentId }, 'reading whether the task is still open failed');
    return null;
  }
};

/**
 * Whether the agent's session got its close reminder before: a Stop hook block is stored as a
 * notice mark, and the close reminder is the only block a session's Stop hook makes. Read from
 * the database so a restarted worker does not remind again.
 */
export const remindedBefore = async (
  repos: Repositories,
  logger: Logger,
  agentId: AgentId,
): Promise<boolean> => {
  try {
    const marks = await repos.marks.listByAgent(agentId);
    return marks.some((m) => {
      const text = m.data['text'];
      return (
        m.kind === 'notice' && typeof text === 'string' && text.startsWith(STOP_FEEDBACK_PREFIX)
      );
    });
  } catch (err) {
    logger.warn({ err, agentId }, 'reading whether the session was reminded failed');
    return false;
  }
};
