import type { Agent, Project, Timestamp } from '@modelboard/shared';
import type { Repositories } from '../domain/ports.ts';

/**
 * Writes the hub's copy of a machine's project, and of one of its agents, on the machine. The
 * agent's config columns only: an agent the machine has keeps its runtime columns, which are the
 * machine's own and reach the hub through the outbox, so no trigger fires. The machine's copy of
 * the project has no machine and no numbering project, as for any project of its own.
 */
export const writeMachineProject = async (r: Repositories, project: Project): Promise<void> => {
  const local = { ...project, machineId: null, numberingProjectId: null };
  if (await r.projects.findById(project.id)) await r.projects.update(local);
  else await r.projects.insert(local);
};

export const writeMachineAgent = async (
  r: Repositories,
  agent: Agent,
  now: Timestamp,
): Promise<void> => {
  const stored = await r.agents.findById(agent.id);
  if (!stored) {
    const parent = agent.parentAgentId ? await r.agents.findById(agent.parentAgentId) : undefined;
    await r.agents.insert({ ...agent, parentAgentId: parent ? agent.parentAgentId : null });
    return;
  }
  if (
    stored.title !== agent.title ||
    stored.model !== agent.model ||
    stored.effort !== agent.effort ||
    stored.account !== agent.account
  ) {
    await r.agents.updateConfig(agent.id, agent, now);
  }
  if (agent.taskId !== null && (stored.taskId !== agent.taskId || stored.role !== agent.role)) {
    await r.agents.setTask(agent.id, agent.taskId, agent.role, now);
  }
  if (JSON.stringify(stored.freshStart) !== JSON.stringify(agent.freshStart)) {
    await r.agents.setFreshStart(agent.id, agent.freshStart, now);
  }
  if (stored.closedAt !== agent.closedAt) await r.agents.setClosed(agent.id, agent.closedAt, now);
};
