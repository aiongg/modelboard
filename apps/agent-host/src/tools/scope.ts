import type { Repositories } from '@modelboard/core';
import { AgentId, OWNER_QUOTE_TOOL, PEER_TOOL_NAMES } from '@modelboard/shared';

/** Whether the owner lets the agents of the machine reach agents elsewhere (`allowAgents`). */
export type AllowAgents = (machineId: string) => Promise<boolean>;

const PEER_TOOLS: ReadonlySet<string> = new Set([
  ...Object.values(PEER_TOOL_NAMES),
  OWNER_QUOTE_TOOL,
]);

/**
 * The other tools work inside the caller's project, which is on the machine. The peer tools reach
 * any agent in the hub's database, so a machine agent that is not allowed to reach others may
 * message only agents on its own machine. Returns the refusal text, or null when the call may go on.
 */
export const scopeRefusal = async (
  deps: { repos: Pick<Repositories, 'agents'>; allowAgents: AllowAgents },
  machineId: string,
  toolName: string,
  args: unknown,
): Promise<string | null> => {
  if (!PEER_TOOLS.has(toolName)) return null;
  // A failed lookup refuses: the limit holds when the hub cannot be asked.
  if (await deps.allowAgents(machineId).catch(() => false)) return null;
  const refused =
    'The owner has not allowed agents on this computer to reach agents elsewhere (Settings → ' +
    'Machines). You can message agents on this computer only; do not retry the rest until the ' +
    'owner allows it.';
  const { machine, agentId, taskId } = (args ?? {}) as {
    machine?: unknown;
    agentId?: unknown;
    taskId?: unknown;
  };
  if (toolName === OWNER_QUOTE_TOOL && taskId !== undefined) return refused;
  if (machine !== undefined && machine !== machineId) return refused;
  if (toolName === PEER_TOOL_NAMES.machines) return refused;
  if (toolName === PEER_TOOL_NAMES.list) return machine === machineId ? null : refused;
  const target = AgentId.safeParse(agentId);
  if (!target.success) return null;
  const found = (await deps.repos.agents.machineOf([target.data])).get(target.data);
  return found === undefined || found === machineId ? null : refused;
};
