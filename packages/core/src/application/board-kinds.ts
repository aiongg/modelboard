import {
  fileName,
  GRID_SIZE,
  ITEM_KIND_SPECS,
  normalizeFilePath,
  NOTE_COLORS,
  NOTE_TEXT_MAX,
  NoteColor,
  noteFirstLine,
} from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentEntryKind,
  AgentId,
  AgentItem,
  BoardId,
  BoardItem,
  FileItem,
  ItemId,
  ItemKind,
  NoteItem,
  Rect,
  Size,
  Timestamp,
  WorkspaceId,
} from '@modelboard/shared';
import { z } from 'zod';
import { clampSize } from '../domain/board-item.ts';
import { InvalidInputError } from '../domain/errors.ts';
import type { FileSystem, Repositories } from '../domain/ports.ts';
import { readFileForAgent } from './files.ts';

/** What the board looks like, loaded once per listing so summaries need no query each. */
export interface BoardView {
  agents: ReadonlyMap<AgentId, Agent>;
}

export interface KindReadContext {
  repos: Repositories;
  fs: FileSystem;
  /** The workspace whose board holds the item. */
  workspaceId: WorkspaceId;
}

export interface KindCreateContext {
  boardId: BoardId;
  itemId: ItemId;
  rect: Rect;
  z: number;
  now: Timestamp;
  /** Real path of the workspace folder. */
  workspacePath: string;
  /** The agent creating the item. */
  callerAgentId: AgentId;
}

export interface KindCreate<Item extends BoardItem, Input extends z.ZodObject> {
  /** Fields carry `.describe()` texts; tool descriptions are built from them. */
  input: Input;
  defaultSize: Size;
  build(input: z.output<Input>, ctx: KindCreateContext): Item;
}

/**
 * How the board operations (agent tools, later the CLI) handle one item kind. Adding a kind adds
 * an entry to `KIND_HANDLERS`, never a new operation. Actions (send, interrupt…) will join as one
 * more member here.
 */
export interface KindHandler<
  Item extends BoardItem,
  CreateInput extends z.ZodObject = z.ZodObject,
> {
  kind: Item['kind'];
  /** What the kind is, for tool descriptions. */
  description: string;
  /** One line for listings. */
  summary(item: Item, view: BoardView): string;
  /** Short name for attachment chips and blocks: a note's first line, an agent's title. */
  title(item: Item, view: BoardView): string;
  /** Detail levels `read` accepts besides the default, with what each adds. */
  readDetails: Readonly<Record<string, string>>;
  read(item: Item, detail: string | undefined, ctx: KindReadContext): Promise<object>;
  /** What an agent receives when the item is attached to a message. */
  attachmentText(item: Item, ctx: KindReadContext): Promise<string>;
  /** Null when this kind is not created through the board operations. */
  create: KindCreate<Item, CreateInput> | null;
  /** Fields an update may set, merged into the data; null when the data never changes. */
  updateData: z.ZodObject | null;
  deletable: boolean;
}

const SUMMARY_MAX = 80;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const NoteCreateInput = z.strictObject({
  text: z
    .string()
    .max(NOTE_TEXT_MAX)
    .describe(`Markdown text, up to ${String(NOTE_TEXT_MAX)} characters`),
  color: NoteColor.optional().describe(`One of ${NOTE_COLORS.join(', ')}; default white`),
});

const note: KindHandler<NoteItem, typeof NoteCreateInput> = {
  kind: 'note',
  description: 'a note holding Markdown text, such as a list, plan or summary',
  summary: (item) => {
    const firstLine = noteFirstLine(item.data.text);
    const length = `${String(item.data.text.length)} chars`;
    return firstLine === null ? `(empty)` : `${clip(firstLine, SUMMARY_MAX)} (${length})`;
  },
  title: (item) => clip(noteFirstLine(item.data.text) ?? 'Empty note', SUMMARY_MAX),
  readDetails: {},
  read: (item) => Promise.resolve(item.data),
  attachmentText: (item) => Promise.resolve(item.data.text),
  create: {
    input: NoteCreateInput,
    // A document rather than a sticky note.
    defaultSize: { width: 20 * GRID_SIZE, height: 26 * GRID_SIZE },
    build: (input, ctx) => ({
      id: ctx.itemId,
      boardId: ctx.boardId,
      kind: 'note',
      x: ctx.rect.x,
      y: ctx.rect.y,
      ...clampSize('note', ctx.rect),
      z: ctx.z,
      data: {
        text: input.text,
        color: input.color ?? 'white',
        source: { agentId: ctx.callerAgentId },
      },
      createdAt: ctx.now,
      updatedAt: ctx.now,
    }),
  },
  updateData: NoteCreateInput.partial(),
  deletable: true,
};

const TRANSCRIPT_RECENT = 40;
const ENTRY_TEXT_MAX = 4_000;
const TOOL_TEXT_MAX = 500;
const TRANSCRIPT_KINDS: readonly AgentEntryKind[] = [
  'user_message',
  'assistant_text',
  'tool_call',
  'permission_request',
  'turn_result',
  'notice',
];

/** A transcript entry as another agent reads it: the gist, long texts shortened. */
const entryForReader = (entry: AgentEntry): object => {
  const head = { seq: entry.seq, kind: entry.kind };
  switch (entry.kind) {
    case 'user_message':
      return {
        ...head,
        from: entry.source === 'user' ? 'user' : { agentId: entry.source.agentId },
        text: clip(entry.text, ENTRY_TEXT_MAX),
        ...(entry.attachments.length > 0 && {
          attached: entry.attachments.map(({ itemId, item }) => ({
            itemId,
            title: item?.title ?? null,
          })),
        }),
      };
    case 'assistant_text':
    case 'thinking':
    case 'notice':
      return { ...head, text: clip(entry.text, ENTRY_TEXT_MAX) };
    case 'tool_call':
      return {
        ...head,
        name: entry.name,
        input: clip(JSON.stringify(entry.input ?? null), TOOL_TEXT_MAX),
        result: entry.result && {
          isError: entry.result.isError,
          text: clip(entry.result.text, TOOL_TEXT_MAX),
        },
      };
    case 'permission_request':
      return { ...head, toolName: entry.toolName, decision: entry.decision };
    case 'turn_result':
      return { ...head, isError: entry.isError, error: entry.error, costUsd: entry.costUsd };
  }
};

const agent: KindHandler<AgentItem> = {
  kind: 'agent',
  description: 'a Claude agent window',
  summary: (item, view) => {
    const found = view.agents.get(item.data.agentId);
    return found ? `${found.title} (${found.status})` : '(agent not found)';
  },
  title: (item, view) => view.agents.get(item.data.agentId)?.title ?? 'Agent',
  readDetails: {
    transcript: `adds the agent's last ${String(TRANSCRIPT_RECENT)} transcript entries`,
  },
  read: async (item, detail, { repos }) => {
    const agentId = item.data.agentId;
    const [found, lastReply, transcript] = await Promise.all([
      repos.agents.findById(agentId),
      repos.entries.listRecent(agentId, 1, ['assistant_text']),
      detail === 'transcript'
        ? repos.entries.listRecent(agentId, TRANSCRIPT_RECENT, TRANSCRIPT_KINDS)
        : Promise.resolve(null),
    ]);
    const reply = lastReply[0];
    return {
      agentId,
      ...(found && {
        title: found.title,
        status: found.status,
        model: found.model,
        effort: found.effort,
        usage: found.usage,
        context: found.context,
      }),
      lastReply: reply?.kind === 'assistant_text' ? clip(reply.text, ENTRY_TEXT_MAX) : null,
      ...(transcript && { transcript: transcript.map(entryForReader) }),
    };
  },
  attachmentText: async (item, ctx) => JSON.stringify(await agent.read(item, undefined, ctx)),
  create: null,
  updateData: null,
  deletable: false,
};

const FileLine = z.number().int().min(1).describe('1-based line to scroll to and highlight');

const FileCreateInput = z.strictObject({
  path: z
    .string()
    .describe(
      "A file or folder in the workspace folder, relative to it or absolute; '' for the folder itself",
    ),
  line: FileLine.optional(),
});

const FileUpdateInput = z.strictObject({
  path: z
    .string()
    .transform((path, ctx) => {
      const normalized = path.startsWith('/') ? null : normalizeFilePath(path, '/');
      if (normalized === null) {
        ctx.addIssue({ code: 'custom', message: 'Give a path relative to the workspace folder' });
        return z.NEVER;
      }
      return normalized;
    })
    .describe('A file or folder relative to the workspace folder')
    .optional(),
  line: FileLine.nullable().optional().describe('1-based line to highlight; null for none'),
});

const fileLabel = (item: FileItem): string => item.data.path || '(workspace folder)';

const file: KindHandler<FileItem, typeof FileCreateInput> = {
  kind: 'file',
  description: 'a file window showing the user a file, screenshot or folder of the workspace',
  summary: (item) => {
    const line = item.data.line == null ? '' : `:${String(item.data.line)}`;
    return clip(`${fileLabel(item)}${line}`, SUMMARY_MAX);
  },
  title: (item) => clip(fileName(item.data.path) || 'Workspace folder', SUMMARY_MAX),
  readDetails: {},
  read: async (item, _detail, ctx) => ({
    ...item.data,
    content: await readFileForAgent(ctx, ctx.workspaceId, item.data.path),
  }),
  attachmentText: (item, ctx) => readFileForAgent(ctx, ctx.workspaceId, item.data.path),
  create: {
    input: FileCreateInput,
    defaultSize: ITEM_KIND_SPECS.file.defaultSize,
    build: (input, ctx) => {
      const path = normalizeFilePath(input.path, ctx.workspacePath);
      if (path === null) {
        throw new InvalidInputError(`${input.path} is not inside the workspace folder`);
      }
      return {
        id: ctx.itemId,
        boardId: ctx.boardId,
        kind: 'file',
        x: ctx.rect.x,
        y: ctx.rect.y,
        ...clampSize('file', ctx.rect),
        z: ctx.z,
        data: { path, ...(input.line !== undefined && { line: input.line }) },
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };
    },
  },
  updateData: FileUpdateInput,
  deletable: true,
};

export const KIND_HANDLERS: {
  readonly [K in ItemKind]: KindHandler<Extract<BoardItem, { kind: K }>>;
} = { note, agent, file };

/** The handler for an item's kind, typed for code that handles every kind alike. */
export const kindHandler = (kind: ItemKind): KindHandler<BoardItem> => KIND_HANDLERS[kind];
