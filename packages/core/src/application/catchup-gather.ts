import { createHash } from 'node:crypto';
import { HOST_MCP_SERVER, taskKey } from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentEntryKind,
  AgentId,
  BoardItem,
  Task,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import type { CatchupCovers, StoredCatchup } from '../domain/catchup.ts';
import { NO_COVERS } from '../domain/catchup.ts';
import { NotFoundError } from '../domain/errors.ts';
import type { Repositories, TranscriptReader } from '../domain/ports.ts';

/** About the most the whole prompt may hold, in characters; past it the oldest chat material goes. */
export const CATCHUP_PROMPT_MAX = 300_000;

const DATA_TAG = 'catchup-data';
const MESSAGE_MAX = 6_000;
const AGENT_MESSAGE_MAX = 3_000;
const PACKET_MAX = 1_500;
const BOARD_CALL_MAX = 4_000;
const REPORT_MAX = 8_000;
const SUBTASK_TEXT_MAX = 1_500;
const BRIEF_MAX = 2_000;
const CARD_LINE_MAX = 600;
/** Sub-agent calls started this long before a chat's cursor may still end after it. */
const REPORT_LOOKBACK_MS = 24 * 60 * 60_000;

/** Board calls whose arguments are what the agent said, with the fields kept of each. */
const BOARD_CALLS: Readonly<Record<string, readonly string[]>> = {
  report: ['state'],
  ask: ['question', 'context', 'options'],
  close: ['outcome', 'summary'],
  handoff: ['summary', 'nextStep'],
  task_create: ['tasks'],
  task_update: ['title', 'brief'],
  task_message: ['message'],
  agent_send: ['message'],
  resource_create: ['kind', 'data'],
  resource_update: ['data', 'edits'],
  // Earlier releases' names.
  card_create: ['kind', 'data'],
  card_update: ['data', 'edits'],
  task_close: ['outcome', 'summary'],
  ask_answer: ['answer'],
  ask_escalate: ['question'],
  catchup_update: ['text'],
  needs_you: ['text'],
};

const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

const READ_KINDS: readonly AgentEntryKind[] = [
  'user_message',
  'assistant_text',
  'tool_call',
  'turn_result',
];

/** Harness markup in prompt text that says nothing the owner wrote. */
const HARNESS_BLOCKS = [
  /<system-reminder>[\s\S]*?<\/system-reminder>/g,
  /<task-notification>[\s\S]*?<\/task-notification>/g,
  /<local-command-[a-z]+>[\s\S]*?<\/local-command-[a-z]+>/g,
  /<command-[a-z]+>[\s\S]*?<\/command-[a-z]+>/g,
];

const clip = (text: string, max: number): string => {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)} […]`;
};

const cleanPrompt = (text: string): string =>
  HARNESS_BLOCKS.reduce((t, block) => t.replace(block, ''), text).trim();

/** Keeps the material from closing the data block or opening another. */
const defang = (text: string): string =>
  text.replace(new RegExp(`<(/?)${DATA_TAG}`, 'gi'), '<$1catchup_data');

const clockTime = (at: string): string => `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`;

const isAfter = (at: string, cursor: string | null): boolean =>
  cursor === null || Date.parse(at) > Date.parse(cursor);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const boardCallName = (name: string): string | null => {
  const prefix = `mcp__${HOST_MCP_SERVER}__`;
  if (!name.startsWith(prefix)) return null;
  const bare = name.slice(prefix.length);
  return bare in BOARD_CALLS ? bare : null;
};

/** One dated piece of a chat's material. */
interface ChatItem {
  at: Timestamp;
  text: string;
}

const userItem = (
  entry: Extract<AgentEntry, { kind: 'user_message' }>,
  first: boolean,
): string | null => {
  if (entry.handoff) return '[harness: handoff request]';
  const text = cleanPrompt(entry.text);
  if (text === '') return null;
  if (first && text.startsWith('# ')) {
    return `[harness: session start]\n${clip(text, PACKET_MAX)}`;
  }
  if (entry.source !== 'user') {
    return `[message from another agent]\n${clip(text, AGENT_MESSAGE_MAX)}`;
  }
  return `OWNER: ${clip(text, MESSAGE_MAX)}`;
};

const boardCallItem = (
  entry: Extract<AgentEntry, { kind: 'tool_call' }>,
  name: string,
): string | null => {
  const input = isRecord(entry.input) ? entry.input : {};
  const args: Record<string, unknown> = {};
  for (const field of BOARD_CALLS[name] ?? []) if (field in input) args[field] = input[field];
  const json = JSON.stringify(args);
  // A mockup's html is page source, not something the agent said.
  if (/_(create|update)$/.test(name) && json.includes('html')) return null;
  return `AGENT [${name}]: ${clip(json, BOARD_CALL_MAX)}`;
};

const reportHeader = (entry: Extract<AgentEntry, { kind: 'tool_call' }>): string => {
  const input = isRecord(entry.input) ? entry.input : {};
  const description = entry.subagent?.description ?? str(input['description']);
  const type = entry.subagent?.agentType ?? (str(input['subagent_type']) || 'general');
  return `[sub-agent "${description}" (${type}) final report]`;
};

export interface ChatMaterial {
  agent: Agent;
  items: ChatItem[];
  /** The chat's new cursor: the last turn end read, or the old cursor when none came after it. */
  cursor: Timestamp | null;
}

/**
 * A chat's material since `cursor`: the owner's and other agents' messages, the agent's replies,
 * its board calls and its sub-agents' final reports. Entries after the last turn end belong to a
 * running turn: they are read, but the cursor stays before them so the next refresh reads that
 * turn again, whole.
 */
export const chatMaterial = async (
  transcripts: TranscriptReader,
  agent: Agent,
  cursor: Timestamp | null,
): Promise<ChatMaterial> => {
  const entries = await transcripts.listFirst(agent.id, Number.MAX_SAFE_INTEGER, READ_KINDS);
  const items: ChatItem[] = [];
  let next = cursor;
  let firstUser = true;
  const reportsFrom = cursor === null ? null : Date.parse(cursor) - REPORT_LOOKBACK_MS;
  const background: Extract<AgentEntry, { kind: 'tool_call' }>[] = [];
  for (const entry of entries) {
    const isNew = isAfter(entry.createdAt, cursor);
    switch (entry.kind) {
      case 'turn_result':
        if (isNew) next = entry.createdAt;
        break;
      case 'user_message': {
        const first = firstUser;
        firstUser = false;
        const text = isNew ? userItem(entry, first) : null;
        if (text !== null) items.push({ at: entry.createdAt, text });
        break;
      }
      case 'assistant_text':
        if (isNew && entry.text.trim() !== '') {
          items.push({ at: entry.createdAt, text: `AGENT: ${clip(entry.text, MESSAGE_MAX)}` });
        }
        break;
      case 'tool_call': {
        if (entry.parentToolUseId !== null) break;
        const board = boardCallName(entry.name);
        if (board !== null) {
          const text = isNew ? boardCallItem(entry, board) : null;
          if (text !== null) items.push({ at: entry.createdAt, text });
          break;
        }
        if (!SUBAGENT_TOOLS.has(entry.name)) break;
        if (reportsFrom !== null && Date.parse(entry.createdAt) < reportsFrom) break;
        const input = isRecord(entry.input) ? entry.input : {};
        if (input['run_in_background'] === true) {
          if (entry.subagent?.status !== 'running') background.push(entry);
          break;
        }
        const at = entry.subagent?.endedAt ?? entry.createdAt;
        const report = entry.result?.text.trim() ?? '';
        if (report !== '' && isAfter(at, cursor)) {
          items.push({ at, text: `${reportHeader(entry)}\n${clip(report, REPORT_MAX)}` });
        }
        break;
      }
      default:
        break;
    }
  }
  // A background run's call only says it was launched: its report is the run's last reply.
  const reports = await Promise.all(
    background.map(async (call) => {
      const steps = await transcripts.stepEntries(agent.id, call.toolUseId);
      const last = steps.findLast(
        (e): e is Extract<AgentEntry, { kind: 'assistant_text' }> =>
          e.kind === 'assistant_text' && e.text.trim() !== '',
      );
      return last !== undefined && isAfter(last.createdAt, cursor)
        ? { at: last.createdAt, text: `${reportHeader(call)}\n${clip(last.text, REPORT_MAX)}` }
        : null;
    }),
  );
  for (const report of reports) if (report !== null) items.push(report);
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { agent, items, cursor: next };
};

/** Whether the chat cannot have anything after `cursor`: idle since then. */
const quietSince = (agent: Agent, cursor: Timestamp | null): boolean =>
  cursor !== null &&
  (agent.status === 'idle' || agent.status === 'error') &&
  agent.lastActivityAt !== null &&
  Date.parse(agent.lastActivityAt) <= Date.parse(cursor);

const cardLine = (item: BoardItem): string => {
  const d: Record<string, unknown> = isRecord(item.data) ? item.data : {};
  switch (item.kind) {
    case 'note':
      return clip(str(d['text']), CARD_LINE_MAX);
    case 'file':
      return str(d['path']);
    case 'image':
      return `${str(d['path'])} — ${str(d['caption'])}`;
    case 'mockup':
      return str(d['title']);
    case 'finding':
      return str(d['claim']);
    case 'test_result':
      return `${str(d['command'])} → ${str(d['outcome'])} (${String(d['passed'])} passed, ${String(d['failed'])} failed)`;
    case 'handoff':
      return clip(str(d['summary']), CARD_LINE_MAX);
    case 'diff':
      return `${str(d['head']) || 'working tree'} vs ${str(d['base']) || 'the default branch'}`;
    case 'link':
      return `${str(d['title'])} ${str(d['url'])}`;
    case 'github':
      return `${str(d['repo'])} ${JSON.stringify(d['items'])}`;
    case 'pointer':
      return clip(str(d['note']), CARD_LINE_MAX);
    default:
      return clip(JSON.stringify(d), 300);
  }
};

const indent = (text: string): string => `  ${text.replace(/\n/g, '\n  ')}`;

export interface GatheredCatchup {
  /** The model's prompt: the material between the data tags. */
  prompt: string;
  /** Whether anything happened since the last refresh; without it no model call is needed. */
  hasNew: boolean;
  /** What the refresh covers once its text is saved. */
  covers: CatchupCovers;
}

export type GatherRepos = Pick<
  Repositories,
  'tasks' | 'projects' | 'agents' | 'items' | 'taskCatchups'
>;

/**
 * A task's material for a refresh of its catch-up: the current text, the task, and what
 * happened since `stored.covers`. `now` becomes the new `covers.until`.
 */
export const gatherCatchup = async (
  repos: GatherRepos,
  transcripts: TranscriptReader,
  taskId: TaskId,
  stored: StoredCatchup | undefined,
  now: Timestamp,
): Promise<GatheredCatchup> => {
  const task = await repos.tasks.findById(taskId);
  if (!task) throw new NotFoundError('task', taskId);
  const covers = stored?.covers ?? NO_COVERS;
  const { until } = covers;
  const [project, chats, children, items] = await Promise.all([
    repos.projects.findById(task.projectId),
    repos.agents.listByTasks([taskId]),
    repos.tasks.listChildren([taskId]),
    repos.items.listByTasks([taskId]),
  ]);
  const keyOf = (t: Task): string => {
    const key = taskKey(project?.taskKey ?? '', t);
    return t.aliases.length === 0 ? key : `${key} (also ${t.aliases.join(', ')})`;
  };

  const childCatchups = new Map(
    (children.length === 0 ? [] : await repos.taskCatchups.findMany(children.map((c) => c.id)))
      .filter((c) => c.text !== '')
      .map((c) => [c.taskId, c.text]),
  );
  const subtasks: Record<TaskId, string> = {};
  for (const child of children) {
    subtasks[child.id] = createHash('sha256')
      .update(
        JSON.stringify([
          child.lifecycle,
          child.state,
          child.closeSummary,
          childCatchups.get(child.id) ?? '',
        ]),
      )
      .digest('base64url')
      .slice(0, 16);
  }
  const changed = children.filter((c) => covers.subtasks[c.id] !== subtasks[c.id]);
  const cards = items.filter((item) => isAfter(item.createdAt, until));

  const materials = await Promise.all(
    chats.map(async (agent): Promise<ChatMaterial> => {
      const cursor = covers.chats[agent.id] ?? null;
      return quietSince(agent, cursor)
        ? { agent, items: [], cursor }
        : await chatMaterial(transcripts, agent, cursor);
    }),
  );

  const chatCovers: Record<AgentId, Timestamp> = { ...covers.chats };
  for (const m of materials) if (m.cursor !== null) chatCovers[m.agent.id] = m.cursor;
  const hasNew =
    changed.length > 0 || cards.length > 0 || materials.some((m) => m.items.length > 0);

  const since = until === null ? 'the start' : clockTime(until);
  const brief = items.find((item) => item.kind === 'note');
  const lines = [
    '# Current Needs you text',
    stored?.updatedAt
      ? `(written ${clockTime(stored.updatedAt)} by ${stored.updatedBy === 'system' ? 'a refresh' : (stored.updatedBy ?? 'unknown')})`
      : '',
    stored === undefined || stored.text.trim() === '' ? '(empty)' : stored.text.trim(),
    '',
    `# Task ${keyOf(task)} ${task.title}`,
    `Lifecycle: ${task.lifecycle}`,
    '',
    '## Brief',
    brief?.kind === 'note' ? clip(brief.data.text, BRIEF_MAX) : '(none)',
    '',
    '## State paragraph (last written by an agent)',
    task.state.trim() || '(none)',
    '',
    `# Sub-tasks changed since ${since}`,
  ];
  for (const child of changed) {
    lines.push(`- ${keyOf(child)} ${child.title} — ${child.lifecycle}`);
    const text = child.lifecycle === 'open' ? child.state : (child.closeSummary ?? '');
    if (text.trim() !== '') lines.push(indent(clip(text, SUBTASK_TEXT_MAX)));
    const catchup = childCatchups.get(child.id);
    if (catchup !== undefined)
      lines.push(indent(`Its Needs you:\n${clip(catchup, SUBTASK_TEXT_MAX)}`));
  }
  if (changed.length === 0) lines.push('(none)');
  lines.push('', `# Cards added since ${since}`);
  for (const item of cards) lines.push(`- ${item.kind}: ${cardLine(item)}`.replace(/\n/g, '\n  '));
  if (cards.length === 0) lines.push('(none)');
  lines.push('', '# Chats');
  const head = lines.join('\n');

  // The newest chat material that fits beside the rest.
  const budget = CATCHUP_PROMPT_MAX - head.length;
  const dated = materials.flatMap((m, chat) =>
    m.items.map((item) => ({ chat, ...item, block: `--- ${clockTime(item.at)}\n${item.text}` })),
  );
  dated.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const kept = new Set<(typeof dated)[number]>();
  let used = 0;
  for (const item of dated) {
    used += item.block.length + 2;
    if (used > budget) break;
    kept.add(item);
  }
  const sections: string[] = [];
  if (kept.size < dated.length) {
    sections.push('(Older chat material was left out to keep this short.)');
  }
  materials.forEach((m, chat) => {
    const blocks = dated
      .filter((item) => item.chat === chat && kept.has(item))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map((item) => item.block);
    if (blocks.length === 0) return;
    const closed = m.agent.closedAt === null ? '' : ' (closed)';
    sections.push(
      `## Chat ${String(chat + 1)}: ${m.agent.title}${closed}\n\n${blocks.join('\n\n')}`,
    );
  });
  if (sections.length === 0) sections.push('(nothing new)');

  const material = `${head}\n\n${sections.join('\n\n')}`;
  return {
    prompt: `<${DATA_TAG}>\n${defang(material)}\n</${DATA_TAG}>`,
    hasNew,
    covers: { chats: chatCovers, until: now, subtasks },
  };
};
