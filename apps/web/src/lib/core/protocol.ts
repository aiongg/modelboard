import {
  HOST_MCP_SERVER,
  OWNER_QUOTE_NO_NOTE,
  TASK_TOOL_NAMES,
  type MessageSource,
  type ToolResult,
} from '@modelboard/shared';

export { isRoutedMessage, isTaskPacket } from '@modelboard/shared';

/**
 * The task protocol's traffic: the session's task tool calls and the Stop hook's feedback, which
 * the chat leaves out (the context rail shows what they produced), and the messages the host
 * routes between tasks, which it folds.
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

/** What a task packet shows as in the chat: the task's brief, and who asked for the task. */
export interface PacketBrief {
  /** The brief as written, without the markers that quote an agent's text; '' for none. */
  readonly text: string;
  /** The key of the task that asked for this one; null when the owner did. */
  readonly from: string | null;
}

const BRIEF_HEADING = '\n## Brief\n';

/** The sections and the reminder `composeTaskPacket` writes after the brief. */
const AFTER_BRIEF = new RegExp(
  `\\n\\n(?:## (?:${[
    'State',
    'Cards',
    'Open asks',
    'Answered asks',
    'Sub-tasks',
    'Waits for',
    'Answers since the last session',
    'Messages since the last session',
    'Handoff from the last session',
    'Note from whoever started this session',
    'Conversation with the owner so far',
  ].join('|')})\\n|You work on this task as one of its sessions\\.)`,
);

/** The brief of a task packet (`isTaskPacket`). */
export const packetBrief = (packet: string): PacketBrief => {
  const at = packet.indexOf(BRIEF_HEADING);
  const head = at === -1 ? packet : packet.slice(0, at);
  const from = /^Requested by: (\S+)/m.exec(head)?.[1] ?? null;
  if (at === -1) return { text: '', from };
  const rest = packet.slice(at + BRIEF_HEADING.length);
  // An agent's brief is quoted and neutralised, so its end marker is the one way out of it.
  const quoted = /^⟦agent-message (\S+) start: [^\n]*⟧\n/.exec(rest);
  if (quoted) {
    const end = rest.indexOf(`\n⟦agent-message ${quoted[1] ?? ''} end⟧`);
    const body = rest.slice(quoted[0].length, end === -1 ? undefined : end);
    return { text: body.trim(), from };
  }
  const end = rest.search(AFTER_BRIEF);
  const body = (end === -1 ? rest : rest.slice(0, end)).trim();
  return { text: body === '(no brief)' ? '' : body, from };
};

/** A sub-task named in a routed message: `- MB-2 "Fix": …` or `Sub-task MB-2 "Fix" asks you`. */
const SUBTASK_UPDATE = /^- (\S+) "(.*?)": /gm;
const SUBTASK_ASK = /^Sub-task (\S+) "(.*)" asks you \(ask /;

/**
 * Who a routed message is from, as its text names them: the sub-task with its key, or how many
 * sub-tasks an update covers. Null when the text names no sub-task.
 */
export const routedSender = (text: string): string | null => {
  const trimmed = text.trimStart();
  const ask = SUBTASK_ASK.exec(trimmed);
  if (ask) return `${ask[1] ?? ''} ${ask[2] ?? ''}`;
  if (!trimmed.startsWith('Updates on sub-tasks of your task:')) return null;
  const subtasks = new Map<string, string>();
  for (const [, key = '', title = ''] of trimmed.matchAll(SUBTASK_UPDATE)) subtasks.set(key, title);
  const [only] = subtasks;
  if (subtasks.size === 1 && only) return `${only[0]} ${only[1]}`;
  return subtasks.size > 1 ? `${String(subtasks.size)} sub-tasks` : null;
};

/** The lines that open and close a quoted agent message, as sent or neutralised inside one. */
const QUOTE_LINE = /^\s*[⟦[]agent[- ]message \S+ (?:start:.*|end)[⟧\]]\s*$/;

/** The lines that open the relaying agent's note in a relayed owner message, and close it. */
const OWNER_NOTE_LINE = /^⟦owner-quote \S+ note:.*⟧$/;
const OWNER_END_LINE = /^⟦owner-quote \S+ end⟧$/;

/**
 * The relaying agent's note in a relayed owner message: the text as sent, or its note section
 * once the transcript holds what the agent received; '' for the default note.
 */
export const ownerQuoteNote = (text: string): string => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => OWNER_NOTE_LINE.test(line));
  const end = lines.findLastIndex((line) => OWNER_END_LINE.test(line));
  const note = (start >= 0 && end > start ? lines.slice(start + 1, end).join('\n') : text).trim();
  return note === OWNER_QUOTE_NO_NOTE ? '' : note;
};

/** A received message's text without the marker lines around quoted agent text. */
export const receivedText = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !QUOTE_LINE.test(line))
    .join('\n')
    .trim();
