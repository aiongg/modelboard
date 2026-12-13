import { DomainError, SPAWN_MAX } from '@modelboard/core';
import type { SpawnAgents } from '@modelboard/core';
import { AgentTitle, Effort, MESSAGE_TEXT_MAX, ModelId, newMessageId } from '@modelboard/shared';
import type { AgentId, InternalMessageInput } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';

export const OPEN_AGENTS_TOOL = 'open_agents';

const inputShape = {
  agents: z
    .array(
      z.object({
        title: AgentTitle.describe('Short window title'),
        prompt: z
          .string()
          .min(1)
          .max(MESSAGE_TEXT_MAX)
          .describe('First message to the new agent; it sees nothing else from this chat'),
        projectPath: z
          .string()
          .min(1)
          .optional()
          .describe('Folder to work in (absolute or ~/…); defaults to this project'),
        model: ModelId.optional().describe('Model alias such as sonnet or opus; defaults to yours'),
        effort: Effort.optional().describe('Effort level; defaults to yours'),
      }),
    )
    .min(1)
    .max(SPAWN_MAX),
};

export interface OpenAgentsDeps {
  spawnAgents: SpawnAgents;
  /** Sends the agent its first message, as the session manager does for the api. */
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
}

const spec = {
  name: OPEN_AGENTS_TOOL,
  description:
    'Open new interactive Claude agents on the Modelboard board, each in its own window next to ' +
    `yours, and start each on its prompt. 1 to ${String(SPAWN_MAX)} agents per call. Returns ` +
    'their ids and titles. Use only when the user wants separate agents they can talk to.',
  inputShape,
};

/** One agent `open_agents` asked for. */
export type OpenAgentSpec = z.output<typeof inputShape.agents>[number];

/**
 * The `open_agents` tool for one agent's sessions, run where the agent host's use cases are.
 * `asSubTasks` handles a call from a session on a task (workers of earlier releases still
 * offer the tool); it returns null for a chat, which opens agents as before.
 */
export const openAgentsTool = (
  deps: OpenAgentsDeps,
  parentAgentId: AgentId,
  asSubTasks: (agents: readonly OpenAgentSpec[]) => Promise<ToolOutcome | null> = () =>
    Promise.resolve(null),
): HostTool =>
  defineHostTool({
    ...spec,
    handler: async ({ agents }) => {
      try {
        const handled = await asSubTasks(agents);
        if (handled) return handled;
        const spawned = await deps.spawnAgents(
          parentAgentId,
          agents.map((a) => ({
            title: a.title,
            projectPath: a.projectPath,
            model: a.model,
            effort: a.effort,
          })),
        );
        await Promise.all(
          spawned.map(({ agent }, i) =>
            deps.sendMessage(agent.id, {
              messageId: newMessageId(),
              text: agents[i]?.prompt ?? '',
              source: { agentId: parentAgentId },
              attachments: [],
            }),
          ),
        );
        const opened = spawned.map(({ agent }) => ({ agentId: agent.id, title: agent.title }));
        return { text: JSON.stringify({ opened }) };
      } catch (err) {
        if (err instanceof DomainError) return { text: err.message, isError: true };
        throw err;
      }
    },
  });

/** The `open_agents` tool as a worker offers it: `run` asks the agent host to run it. */
export const forwardedOpenAgentsTool = (run: (args: unknown) => Promise<ToolOutcome>): HostTool =>
  defineHostTool({ ...spec, handler: (args) => run(args) });
