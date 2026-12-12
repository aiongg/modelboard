/** The MCP server through which the agent host offers its own tools to agents. */
export const HOST_MCP_SERVER = 'modelboard';

/** The board tools' names as the agent host defines them. */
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

/** A host tool's name as Claude Code reports it in transcripts, e.g. `mcp__modelboard__board_read`. */
export const hostToolName = (name: string): string => `mcp__${HOST_MCP_SERVER}__${name}`;
