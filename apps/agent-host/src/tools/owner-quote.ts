import {
  AgentId,
  OWNER_QUOTE_TOOL,
  PEER_HOPS_MAX,
  PEER_RATE,
  PEER_TOOL_NAMES,
  TASK_TOOL_NAMES,
  TaskIdOrKey,
} from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';

export const OWNER_QUOTE_SPEC = {
  name: OWNER_QUOTE_TOOL,
  description:
    'Relay a message the owner typed in your chat to another agent (agentId) or task (taskId, ' +
    `routed like ${TASK_TOOL_NAMES.message}), as the owner’s own words, verified by Modelboard. ` +
    'Use it when the owner answers, in your chat, something another agent needs from them: an ' +
    'approval for a sub-task, a decision. The recipient may take it as the owner’s consent, ' +
    `which it never does for ${PEER_TOOL_NAMES.send} or ${TASK_TOOL_NAMES.message}. It relays ` +
    'the owner’s latest message in your chat, or with `contains` the latest that contains that ' +
    'text; only messages the owner typed qualify. The recipient also sees your last reply ' +
    'before it, so the answer reads with its question, and your note marked as your text. ' +
    `Each agent may send ${String(PEER_RATE.messages)} messages a minute; a chain of messages ` +
    `between agents ends after ${String(PEER_HOPS_MAX)}.`,
  inputShape: {
    agentId: AgentId.optional().describe('The agent to send it to; or give taskId'),
    taskId: TaskIdOrKey.optional().describe('The task to send it to (e.g. AT-20); or give agentId'),
    contains: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe(
        'A part of the owner’s message exactly as they wrote it, to relay an earlier one; ' +
          'leave out for their latest',
      ),
    note: z
      .string()
      .trim()
      .min(1)
      .max(2_000)
      .optional()
      .describe('What you relay it for, in a sentence or two; shown as your text'),
  },
} as const;

/** The tool as a worker offers it: `run` asks the agent host to run it. */
export const forwardedOwnerQuoteTool = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool =>
  defineHostTool({ ...OWNER_QUOTE_SPEC, handler: (args) => run(OWNER_QUOTE_TOOL, args) });
