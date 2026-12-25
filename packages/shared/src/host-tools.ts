/** The MCP server through which the agent host offers its own tools to agents. */
export const HOST_MCP_SERVER = 'modelboard';

/** The tools for the resources on tasks (the cards of the task panel). */
export const RESOURCE_TOOL_NAMES = {
  list: 'resource_list',
  read: 'resource_read',
  create: 'resource_create',
  update: 'resource_update',
  delete: 'resource_delete',
} as const;

/**
 * Earlier releases' names for the resource tools, for the whole project. Their workers still
 * call them, and their transcripts hold them.
 */
export const BOARD_TOOL_NAMES = {
  list: 'board_list',
  read: 'board_read',
  create: 'board_create',
  update: 'board_update',
  delete: 'board_delete',
} as const;

/** The tools agents use to reach agents on this and other instances (`peer.ts`). */
export const PEER_TOOL_NAMES = {
  machines: 'machines_list',
  list: 'agents_list',
  read: 'agent_read',
  send: 'agent_send',
} as const;

/** Relays a message the owner typed to another agent or task, verified by the agent host. */
export const OWNER_QUOTE_TOOL = 'owner_quote_send';

/** Returns how-to text on working with the board; the worker answers it itself. */
export const GUIDE_TOOL = 'guide';

/** The note a relayed owner message carries when the relaying agent gave none. */
export const OWNER_QUOTE_NO_NOTE = 'Relaying the owner’s message.';

/** The tools of a session's task (design §4.1), bound to the calling session's task. */
export const TASK_TOOL_NAMES = {
  get: 'task_get',
  report: 'report',
  ask: 'ask',
  show: 'show',
  close: 'close',
  closeOther: 'task_close',
  merge: 'task_merge',
  handoff: 'handoff',
  handoffLog: 'handoff_log',
  catchupUpdate: 'catchup_update',
  needsYou: 'needs_you',
  create: 'task_create',
  update: 'task_update',
  list: 'task_list',
  read: 'task_read',
  message: 'task_message',
  askAnswer: 'ask_answer',
  askEscalate: 'ask_escalate',
} as const;

/** Earlier releases' names for the resource tools, for a task's cards. */
export const CARD_TOOL_NAMES = {
  list: 'card_list',
  read: 'card_read',
  create: 'card_create',
  update: 'card_update',
  delete: 'card_delete',
} as const;

/**
 * The calls that end a turn on a task legitimately (design §4.2). A worker sees every host tool
 * it forwards, so it tracks per turn whether one of these was made.
 */
export const PROTOCOL_TOOL_NAMES = [
  TASK_TOOL_NAMES.report,
  TASK_TOOL_NAMES.ask,
  TASK_TOOL_NAMES.close,
  TASK_TOOL_NAMES.handoff,
] as const;
export type ProtocolToolName = (typeof PROTOCOL_TOOL_NAMES)[number];

const PROTOCOL_SET: ReadonlySet<string> = new Set(PROTOCOL_TOOL_NAMES);

/**
 * The protocol call a host tool name stands for, by its bare name (`report`) or as Claude Code
 * reports it (`mcp__modelboard__report`); null for any other tool.
 */
export const protocolCallOf = (toolName: string): ProtocolToolName | null => {
  const prefix = `mcp__${HOST_MCP_SERVER}__`;
  const bare = toolName.startsWith(prefix) ? toolName.slice(prefix.length) : toolName;
  return PROTOCOL_SET.has(bare) ? (bare as ProtocolToolName) : null;
};

/** A host tool's name as Claude Code reports it in transcripts, e.g. `mcp__modelboard__resource_read`. */
export const hostToolName = (name: string): string => `mcp__${HOST_MCP_SERVER}__${name}`;
