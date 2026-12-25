import { HOST_MCP_SERVER } from '@modelboard/shared';

/** Short labels for the tools the agent host offers, by bare tool name. */
const HOST_LABELS: Record<string, string> = {
  task_get: 'Task packet',
  report: 'Report',
  ask: 'Ask',
  show: 'Show',
  close: 'Close',
  task_close: 'Close task',
  task_merge: 'Merge task',
  handoff: 'Hand off',
  handoff_log: 'Read handoff log',
  catchup_update: 'Update needs you',
  needs_you: 'Update needs you',
  task_create: 'Create task',
  task_update: 'Update task',
  task_list: 'List tasks',
  task_read: 'Read task',
  task_message: 'Message task',
  ask_answer: 'Answer ask',
  ask_escalate: 'Escalate ask',
  resource_list: 'List resources',
  resource_read: 'Read resource',
  resource_create: 'Add resource',
  resource_update: 'Update resource',
  resource_delete: 'Delete resource',
  board_list: 'List resources',
  board_read: 'Read resource',
  board_create: 'Add resource',
  board_update: 'Update resource',
  board_delete: 'Delete resource',
  card_list: 'List resources',
  card_read: 'Read resource',
  card_create: 'Add resource',
  card_update: 'Update resource',
  card_delete: 'Delete resource',
  machines_list: 'List machines',
  agents_list: 'List agents',
  agent_read: 'Read agent',
  agent_send: 'Message agent',
  open_agents: 'Open agents',
  guide: 'Read guide',
};

const spaced = (text: string): string => text.replaceAll('_', ' ');

/** A readable name for a tool call; built-in tools keep their name. */
export const toolLabel = (name: string): string => {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!match) return name;
  const [, server = '', tool = ''] = match;
  if (server === HOST_MCP_SERVER) return HOST_LABELS[tool] ?? spaced(tool);
  return `${spaced(server.replace(/^claude_ai_/, ''))}: ${spaced(tool)}`;
};
