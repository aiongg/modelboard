import {
  AgentId,
  OWNER_QUOTE_TOOL,
  PEER_TOOL_NAMES,
  TASK_TOOL_NAMES,
  TaskIdOrKey,
} from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';

export const OWNER_QUOTE_SPEC = {
  name: OWNER_QUOTE_TOOL,
  alwaysLoad: true,
  description:
    'Relay a message the owner typed in your chat to an agent or task that needs their approval ' +
    `or decision. It counts as consent, which ${TASK_TOOL_NAMES.message} ` +
    `and ${PEER_TOOL_NAMES.send} never do. Sends their latest message, with your reply before it.`,
  inputShape: {
    agentId: AgentId.optional().describe('Give this or taskId'),
    taskId: TaskIdOrKey.optional().describe('Id or key'),
    contains: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe('Part of an earlier message, exactly as typed, to relay that one'),
    note: z
      .string()
      .trim()
      .min(1)
      .max(2_000)
      .optional()
      .describe('What it is for; shown as your text'),
  },
} as const;

/** The tool as a worker offers it: `run` asks the agent host to run it. */
export const forwardedOwnerQuoteTool = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool =>
  defineHostTool({ ...OWNER_QUOTE_SPEC, handler: (args) => run(OWNER_QUOTE_TOOL, args) });
