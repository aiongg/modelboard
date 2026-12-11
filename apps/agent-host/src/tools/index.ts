import type { BoardOperations } from '@modelboard/core';
import type { AgentId } from '@modelboard/shared';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';
import { BOARD_TOOL_NAMES } from '@modelboard/shared';
import { boardTools, forwardedBoardTools } from './board.ts';
import { forwardedOpenAgentsTool, OPEN_AGENTS_TOOL, openAgentsTool } from './open-agents.ts';
import type { OpenAgentsDeps } from './open-agents.ts';

/** Appended to every agent's system prompt. */
export const MODELBOARD_PROMPT_NOTE = [
  'You run inside Modelboard, a board where the user works with several Claude agents, each in',
  'its own window, next to notes. When the user asks you to open, start or hand work to separate',
  `agents they can talk to themselves, use the \`${OPEN_AGENTS_TOOL}\` tool: each new agent gets`,
  'its own window and starts on the prompt you write, so make each prompt self-contained. For',
  'work you do on your own behalf, keep using subagents as usual. The `board_*` tools let you see',
  'and change the board: when you produce a long list, plan or report the user will want to keep',
  `in view, put it in a note with \`${BOARD_TOOL_NAMES.create}\` and keep that note up to date.`,
].join(' ');

export interface HostToolDeps extends OpenAgentsDeps {
  board: BoardOperations;
}

/** Every tool the agent host runs for an agent. */
export const hostTools = (deps: HostToolDeps, agentId: AgentId): HostTool[] => [
  openAgentsTool(deps, agentId),
  ...boardTools(deps.board, agentId),
];

/** The same tools as a worker offers them: `run` asks the agent host to run one by name. */
export const forwardedHostTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] => [
  forwardedOpenAgentsTool((args) => run(OPEN_AGENTS_TOOL, args)),
  ...forwardedBoardTools(run),
];
