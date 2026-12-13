import {
  NOT_A_CARD,
  diffLabel,
  fileName,
  GitRef,
  GITHUB_ITEMS_MAX,
  GITHUB_ITEM_NOTE_MAX,
  GITHUB_NOTE_MAX,
  GITHUB_TITLE_MAX,
  GRID_SIZE,
  GithubItemNotes,
  GithubNote,
  GithubNumbers,
  GithubRepo,
  GithubTitle,
  normalizeFilePath,
  NOTE_COLORS,
  NOTE_TEXT_MAX,
  NoteColor,
  noteFirstLine,
  selectionRange,
} from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentEntryKind,
  AgentId,
  AgentItem,
  BoardId,
  BoardItem,
  DiffItem,
  FileItem,
  GithubItem,
  GithubItemInfo,
  ItemId,
  ItemKind,
  NoteItem,
  Rect,
  Size,
  Timestamp,
} from '@modelboard/shared';
import { z } from 'zod';
import { clampSize } from '../domain/board-item.ts';
import { InvalidInputError } from '../domain/errors.ts';
import type {
  FileSystem,
  GithubSource,
  GitSource,
  Repositories,
  TranscriptReader,
} from '../domain/ports.ts';
import { CARD_KIND_HANDLERS } from './card-kinds.ts';
import { diffTextForAgent } from './diff.ts';
import { readFileForAgent, readImageForAgent, readSelectionForAgent } from './files.ts';
import type { AgentImage } from './files.ts';

/** What the board looks like, loaded once per listing so summaries need no query each. */
export interface BoardView {
  agents: ReadonlyMap<AgentId, Agent>;
}

export interface KindReadContext {
  repos: Repositories;
  transcripts: TranscriptReader;
  fs: FileSystem;
  github: GithubSource;
  git: GitSource;
  /** Folder of the project the item is on. */
  projectPath: string;
}

export interface KindCreateContext {
  boardId: BoardId;
  itemId: ItemId;
  rect: Rect;
  z: number;
  now: Timestamp;
  /** Real path of the project folder. */
  projectPath: string;
  /** The agent creating the item. */
  callerAgentId: AgentId;
}

/** Find-and-replace edit of a text field; `old` must occur once unless `all` is set. */
export const TextEdit = z.strictObject({
  old: z.string().min(1).describe('Text to find, exactly as in the note'),
  new: z.string().describe('Replacement text'),
  all: z.boolean().optional().describe('Replace every occurrence instead of requiring one'),
});
export type TextEdit = z.infer<typeof TextEdit>;
export const TEXT_EDITS_MAX = 20;

export type EditsResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; message: string };

/** Applies the edits in order; stops at the first one whose `old` is missing or ambiguous. */
export const applyTextEdits = (
  text: string,
  edits: readonly TextEdit[],
  max: number,
): { ok: true; text: string } | { ok: false; message: string } => {
  let result = text;
  for (const [index, edit] of edits.entries()) {
    const label = `Edit ${String(index + 1)}`;
    const count = result.split(edit.old).length - 1;
    if (count === 0) return { ok: false, message: `${label}: old text not found` };
    if (count > 1 && edit.all !== true) {
      return {
        ok: false,
        message: `${label}: old text occurs ${String(count)} times; add context to make it unique or set all`,
      };
    }
    result = result.split(edit.old).join(edit.new);
  }
  if (result.length > max) {
    return {
      ok: false,
      message: `The edited text is ${String(result.length)} characters; the limit is ${String(max)}`,
    };
  }
  return { ok: true, text: result };
};

export interface KindCreate<Item extends BoardItem, Input extends z.ZodObject> {
  /** Fields carry `.describe()` texts; tool descriptions are built from them. */
  input: Input;
  /** A size of its own for items created here; else the kind's size for new windows. */
  defaultSize?: Size;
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
  /** An image the model sees next to the attachment's text, or a note on why it doesn't. */
  attachmentImage?(item: Item, ctx: KindReadContext): Promise<AgentImage | { note: string } | null>;
  /** Null when this kind is not created through the board operations. */
  create: KindCreate<Item, CreateInput> | null;
  /** Fields an update may set, merged into the data; null when the data never changes. */
  updateData: z.ZodObject | null;
  /** Present when the kind's text can be changed by find-and-replace; returns the data to merge. */
  applyEdits?(item: Item, edits: readonly TextEdit[]): EditsResult;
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
      ...NOT_A_CARD,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    }),
  },
  updateData: NoteCreateInput.partial(),
  applyEdits: (item, edits) => {
    const result = applyTextEdits(item.data.text, edits, NOTE_TEXT_MAX);
    return result.ok ? { ok: true, data: { text: result.text } } : result;
  },
  deletable: true,
};

/** Entries `board_read` returns for an agent with detail `transcript`. */
export const TRANSCRIPT_RECENT = 40;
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
        from: entry.handoff
          ? entry.manualHandoff
            ? 'handoff request from the user'
            : 'automatic handoff request'
          : entry.source === 'user'
            ? 'user'
            : 'peer' in entry.source
              ? {
                  agentId: entry.source.agentId,
                  title: entry.source.peer.title,
                  machine: entry.source.peer.machineId,
                  machineName: entry.source.peer.machineName,
                }
              : { agentId: entry.source.agentId },
        text: clip(entry.text, ENTRY_TEXT_MAX),
        ...(entry.pickup && {
          pickedUpFrom: { agentId: entry.pickup.agentId, title: entry.pickup.title },
        }),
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
  read: async (item, detail, { repos, transcripts }) => {
    const agentId = item.data.agentId;
    const [found, lastReply, transcript] = await Promise.all([
      repos.agents.findById(agentId),
      transcripts.listRecent(agentId, 1, ['assistant_text']),
      detail === 'transcript'
        ? transcripts.listRecent(agentId, TRANSCRIPT_RECENT, TRANSCRIPT_KINDS)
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
      "A file or folder in the project folder, relative to it or absolute; '' for the folder itself",
    ),
  line: FileLine.optional(),
});

const FileUpdateInput = z.strictObject({
  path: z
    .string()
    .transform((path, ctx) => {
      const normalized = path.startsWith('/') ? null : normalizeFilePath(path, '/');
      if (normalized === null) {
        ctx.addIssue({ code: 'custom', message: 'Give a path relative to the project folder' });
        return z.NEVER;
      }
      return normalized;
    })
    .describe('A file or folder relative to the project folder')
    .optional(),
  line: FileLine.nullable().optional().describe('1-based line to highlight; null for none'),
});

const fileLabel = (item: FileItem): string => item.data.path || '(project folder)';

const fileText = (item: FileItem, ctx: KindReadContext): Promise<string> =>
  item.data.selection
    ? readSelectionForAgent(ctx.fs, ctx.projectPath, item.data.path, item.data.selection)
    : readFileForAgent(ctx.fs, ctx.projectPath, item.data.path);

const file: KindHandler<FileItem, typeof FileCreateInput> = {
  kind: 'file',
  description:
    'a file window showing the user a file or folder of the project, such as an image, a ' +
    'screenshot or a PDF you saved there',
  summary: (item) => {
    const line = item.data.line == null ? '' : `:${String(item.data.line)}`;
    return clip(`${fileLabel(item)}${line}`, SUMMARY_MAX);
  },
  title: (item) => {
    const range = item.data.selection ? `:${selectionRange(item.data.selection)}` : '';
    return clip(`${fileName(item.data.path) || 'Project folder'}${range}`, SUMMARY_MAX);
  },
  readDetails: {},
  read: async (item, _detail, ctx) => {
    const { selection, ...data } = item.data;
    delete data.fit;
    const content = await fileText(item, ctx);
    return selection
      ? {
          selection: `Lines ${selectionRange(selection)} are selected; the user wants you to look at them.`,
          ...data,
          content,
        }
      : { ...data, content };
  },
  attachmentText: (item, ctx) => fileText(item, ctx),
  attachmentImage: (item, ctx) => readImageForAgent(ctx.fs, ctx.projectPath, item.data.path),
  create: {
    input: FileCreateInput,
    build: (input, ctx) => {
      const path = normalizeFilePath(input.path, ctx.projectPath);
      if (path === null) {
        throw new InvalidInputError(`${input.path} is not inside the project folder`);
      }
      return {
        id: ctx.itemId,
        boardId: ctx.boardId,
        kind: 'file',
        x: ctx.rect.x,
        y: ctx.rect.y,
        ...clampSize('file', ctx.rect),
        z: ctx.z,
        data: { path, ...(input.line !== undefined && { line: input.line }), fit: true },
        ...NOT_A_CARD,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };
    },
  },
  updateData: FileUpdateInput,
  deletable: true,
};

const GithubCreateInput = z.strictObject({
  repo: GithubRepo.describe('The repository as owner/name'),
  items: GithubNumbers.describe(
    `Issue and pull request numbers, up to ${String(GITHUB_ITEMS_MAX)}`,
  ),
  title: GithubTitle.optional().describe(
    `Window title, 1 to ${String(GITHUB_TITLE_MAX)} characters; the repository name when left out`,
  ),
  note: GithubNote.optional().describe(
    `Markdown shown under the title, up to ${String(GITHUB_NOTE_MAX)} characters`,
  ),
  itemNotes: GithubItemNotes.optional().describe(
    `Plain-text note per issue or PR, keyed by its number as a string (for example {"12": "waiting on review"}), up to ${String(GITHUB_ITEM_NOTE_MAX)} characters each and ${String(GITHUB_ITEMS_MAX)} keys. board_update replaces the whole record, so send every note you want to keep`,
  ),
});

const githubSummary = (data: GithubItem['data']): string =>
  `${data.repo} ${data.items.length === 0 ? '(no items)' : data.items.map((n) => `#${String(n)}`).join(', ')}`;

const githubBlock = (info: GithubItemInfo): string => {
  if (info.type === 'missing') return `#${String(info.number)}: not found in this repository`;
  const lines = [
    `#${String(info.number)} ${info.title}`,
    `${info.type === 'pull_request' ? (info.isDraft ? 'Draft pull request' : 'Pull request') : 'Issue'}, ${info.state}, by ${info.author ?? 'unknown'}`,
    `Labels: ${info.labels.map((l) => l.name).join(', ') || 'none'}`,
  ];
  if (info.type === 'pull_request') {
    lines.push(
      `Branch: ${info.headRefName}`,
      `Review: ${info.reviewDecision.replace('_', ' ')}; ${info.mergeable}`,
      `CI: ${info.ci.state}${info.ci.failing.length > 0 ? ` (failing: ${info.ci.failing.join(', ')})` : ''}`,
    );
  } else if (info.closingPullRequests.length > 0) {
    lines.push(
      `Closed by: ${info.closingPullRequests.map((p) => `#${String(p.number)} (${p.state})`).join(', ')}`,
    );
  }
  if (info.body !== '') lines.push('', info.body);
  lines.push('', info.url);
  return lines.join('\n');
};

/** The tracked items as text for an agent, or why they could not be read. */
const githubText = async (
  item: GithubItem,
  { github, projectPath }: KindReadContext,
): Promise<string> => {
  if (item.data.items.length === 0) return `${item.data.repo}: no issues or pull requests tracked`;
  const result = await github.items(item.data.repo, item.data.items, projectPath);
  if (!result.ok) return `${item.data.repo}: could not read GitHub: ${result.message}`;
  return result.items.map(githubBlock).join('\n\n---\n\n');
};

const githubKind: KindHandler<GithubItem, typeof GithubCreateInput> = {
  kind: 'github',
  description:
    'a window that tracks GitHub issues and PRs the user asked you to work on; shows state and CI live',
  summary: (item) => githubSummary(item.data),
  title: (item) => item.data.title ?? item.data.repo,
  readDetails: {},
  read: async (item, _detail, ctx) => ({ ...item.data, text: await githubText(item, ctx) }),
  attachmentText: (item, ctx) => githubText(item, ctx),
  create: {
    input: GithubCreateInput,
    build: (input, ctx) => ({
      id: ctx.itemId,
      boardId: ctx.boardId,
      kind: 'github',
      x: ctx.rect.x,
      y: ctx.rect.y,
      ...clampSize('github', ctx.rect),
      z: ctx.z,
      data: {
        repo: input.repo,
        items: input.items,
        ...(input.title !== undefined && { title: input.title }),
        ...(input.note !== undefined && { note: input.note }),
        ...(input.itemNotes !== undefined && { itemNotes: input.itemNotes }),
      },
      ...NOT_A_CARD,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    }),
  },
  updateData: GithubCreateInput.partial(),
  deletable: true,
};

const DiffCreateInput = z.strictObject({
  head: GitRef.optional().describe(
    'Branch or commit to show against the base; leave out for the uncommitted working tree',
  ),
  base: GitRef.optional().describe('Branch or commit to compare with; default main (or master)'),
  path: z
    .string()
    .optional()
    .describe('A changed file relative to the project folder; leave out for the list of files'),
});

const normalizeDiffPath = (path: string, root: string): string => {
  const normalized = normalizeFilePath(path, root);
  if (normalized === null) throw new InvalidInputError(`${path} is not inside the project folder`);
  return normalized;
};

const diffKind: KindHandler<DiffItem, typeof DiffCreateInput> = {
  kind: 'diff',
  description:
    'a window showing the user a git diff of the project: the uncommitted changes, or a branch ' +
    "against the main branch, as a list of changed files and each file's changes",
  summary: (item) =>
    clip(
      `${diffLabel(item.data)}${item.data.path === null ? '' : ` ${item.data.path}`}`,
      SUMMARY_MAX,
    ),
  title: (item) =>
    clip(
      `Diff ${diffLabel(item.data)}${item.data.path === null ? '' : ` ${fileName(item.data.path)}`}`,
      SUMMARY_MAX,
    ),
  readDetails: {},
  read: async (item, _detail, ctx) => ({
    ...item.data,
    text: await diffTextForAgent(ctx.git, ctx.projectPath, item.data),
  }),
  attachmentText: (item, ctx) => diffTextForAgent(ctx.git, ctx.projectPath, item.data),
  create: {
    input: DiffCreateInput,
    build: (input, ctx) => ({
      id: ctx.itemId,
      boardId: ctx.boardId,
      kind: 'diff',
      x: ctx.rect.x,
      y: ctx.rect.y,
      ...clampSize('diff', ctx.rect),
      z: ctx.z,
      data: {
        base: input.base ?? null,
        head: input.head ?? null,
        path: input.path === undefined ? null : normalizeDiffPath(input.path, ctx.projectPath),
      },
      ...NOT_A_CARD,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    }),
  },
  updateData: DiffCreateInput.extend({
    head: GitRef.nullable().optional(),
    base: GitRef.nullable().optional(),
    path: z
      .string()
      .nullable()
      .transform((path, ctx) => {
        if (path === null) return null;
        const normalized = path.startsWith('/') ? null : normalizeFilePath(path, '/');
        if (normalized === null) {
          ctx.addIssue({ code: 'custom', message: 'Give a path relative to the project folder' });
          return z.NEVER;
        }
        return normalized;
      })
      .optional(),
  }),
  deletable: true,
};

export const KIND_HANDLERS: {
  readonly [K in ItemKind]: KindHandler<Extract<BoardItem, { kind: K }>>;
} = { note, agent, github: githubKind, file, diff: diffKind, ...CARD_KIND_HANDLERS };

/** The handler for an item's kind, typed for code that handles every kind alike. */
export const kindHandler = (kind: ItemKind): KindHandler<BoardItem> => KIND_HANDLERS[kind];
