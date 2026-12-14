import {
  HOST_MCP_SERVER,
  TASK_TOOL_NAMES,
  type MessageSource,
  type ToolResult,
} from '@modelboard/shared';

/**
 * The task protocol's traffic, which the chat leaves out: the session's task tool calls, the
 * messages the host routes between tasks and the Stop hook's feedback. Agents still get all of
 * it; the context rail shows what it produced.
 */

const PREFIX = `mcp__${HOST_MCP_SERVER}__`;

/** The task tools whose calls the chat leaves out. */
const HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  TASK_TOOL_NAMES.report,
  TASK_TOOL_NAMES.ask,
  TASK_TOOL_NAMES.close,
  TASK_TOOL_NAMES.create,
  TASK_TOOL_NAMES.show,
  TASK_TOOL_NAMES.handoff,
]);

/**
 * A task tool call the chat leaves out. A call that failed stays a tool row, so the error can
 * be read.
 */
export const isTaskToolCall = (name: string, result: ToolResult | null): boolean =>
  result?.isError !== true &&
  HIDDEN_TOOLS.has(name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name);

/** What Claude Code puts before the reason a Stop hook gave for holding a turn. */
const STOP_HOOK_FEEDBACK = 'Stop hook feedback:';

/**
 * The Stop hook's feedback, which continues the turn it held. A reloaded transcript has it as a
 * message from the user; the host stores it as a notice.
 */
export const isStopHookFeedback = (text: string, source: MessageSource): boolean =>
  source === 'user' && text.trimStart().startsWith(STOP_HOOK_FEEDBACK);

/** First lines of the messages the agent host's task router composes. */
const ROUTED_STARTS = [
  /^Updates on sub-tasks of your task:/,
  /^Sub-task \S+ ".*" asks you \(ask /,
  /^Your ask \S+ \(".*"\) was answered by /,
];

/** A message the host routed between tasks: no text of the owner's. */
export const isRoutedMessage = (text: string): boolean => {
  const trimmed = text.trimStart();
  return ROUTED_STARTS.some((start) => start.test(trimmed));
};

/**
 * The first message of a task session: the task packet the host composed (`# KEY Title`, then
 * `Task id: …`).
 */
export const isTaskPacket = (messageText: string): boolean =>
  /^# \S+ [^\n]*\nTask id: /.test(messageText);
