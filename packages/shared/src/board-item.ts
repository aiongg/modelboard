import { z } from 'zod';
import type { Size } from './geometry.ts';
import {
  FindingData,
  HandoffData,
  ImageData,
  LinkData,
  MockupData,
  PointerData,
  TestResultData,
} from './card-kinds.ts';
import { DiffData } from './diff.ts';
import { ProjectFilePath } from './fs.ts';
import { GithubData } from './github.ts';
import { AgentId, BoardId, ItemId, TaskId } from './ids.ts';
import { GRID_SIZE } from './layout/grid.ts';
import { Timestamp } from './timestamps.ts';

export const NOTE_COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'white'] as const;
export const NoteColor = z.enum(NOTE_COLORS);
export type NoteColor = z.infer<typeof NoteColor>;

export const NOTE_TEXT_MAX = 100_000;

export const NoteData = z.object({
  text: z.string().max(NOTE_TEXT_MAX),
  color: NoteColor,
  /** The agent this note came from, if any. */
  source: z.object({ agentId: AgentId }).optional(),
});
export type NoteData = z.infer<typeof NoteData>;

/** A note's first non-empty line without heading marks, or null when it has none. */
export const noteFirstLine = (text: string): string | null =>
  text
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length > 0) ?? null;

export const AgentItemData = z.object({ agentId: AgentId });
export type AgentItemData = z.infer<typeof AgentItemData>;

/** Whole lines of a file, 1-based and inclusive. */
export const FileSelection = z
  .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
  .refine((s) => s.from <= s.to, 'from is after to');
export type FileSelection = z.infer<typeof FileSelection>;

/** `12-40`, or `12` for one line. */
export const selectionRange = (selection: FileSelection): string =>
  selection.from === selection.to
    ? String(selection.from)
    : `${String(selection.from)}-${String(selection.to)}`;

export const FILE_SIDEBAR_MIN_WIDTH = 160;
export const FILE_SIDEBAR_MAX_WIDTH = 1_200;

/** A file window's sidebar on wide windows: its width and whether it shows. */
export const FileSidebar = z.object({
  width: z.number().min(FILE_SIDEBAR_MIN_WIDTH).max(FILE_SIDEBAR_MAX_WIDTH),
  open: z.boolean(),
});
export type FileSidebar = z.infer<typeof FileSidebar>;

/** What a file window without saved sidebar settings shows. */
export const FILE_SIDEBAR_DEFAULT: FileSidebar = { width: 240, open: true };

/** A file window: a file (`path` to it), or a folder (`path` to it) revealed in its sidebar. */
export const FileData = z.object({
  /** Relative to the project folder; `''` is the folder itself. */
  path: ProjectFilePath,
  /** 1-based line to scroll to and highlight; null clears it. */
  line: z.number().int().min(1).nullable().optional(),
  /** Lines the user selected to point an agent at; null or absent for none. */
  selection: FileSelection.nullable().optional(),
  /** Absent until the user resizes or toggles the sidebar: `FILE_SIDEBAR_DEFAULT`. */
  sidebar: FileSidebar.optional(),
  /**
   * Set on a new window: the first client that shows a text file in it fits the window's width
   * to the code once, then clears this. Absent: false.
   */
  fit: z.boolean().optional(),
});
export type FileData = z.infer<typeof FileData>;

/** Kinds the canvas shows as windows. */
export const CANVAS_KINDS = ['note', 'agent', 'github', 'file', 'diff'] as const;
export type CanvasKind = (typeof CANVAS_KINDS)[number];

/** Kinds that exist only as a task's cards. */
export const CARD_KINDS = [
  'finding',
  'image',
  'mockup',
  'test_result',
  'handoff',
  'link',
  'pointer',
] as const;

export const ITEM_KINDS = [...CANVAS_KINDS, ...CARD_KINDS] as const;
export const ItemKind = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof ItemKind>;

/** Kinds of card that count as evidence when an agent closes a task as done. */
export const EVIDENCE_KINDS: ReadonlySet<string> = new Set<ItemKind>([
  'diff',
  'github',
  'finding',
  'image',
  'mockup',
  'test_result',
]);

export const ITEM_MAX_SIZE = 10_000;

/** World coordinates are unbounded; zod 4 numbers already reject NaN and Infinity. */
const Coordinate = z.number();
const Dimension = z.number().positive().max(ITEM_MAX_SIZE);

const ItemBase = z.object({
  id: ItemId,
  boardId: BoardId,
  x: Coordinate,
  y: Coordinate,
  width: Dimension,
  height: Dimension,
  /** Stacking order; higher is in front. */
  z: z.number().int(),
  // A card: an item kept by a task. The rect is unused for cards. Each card field defaults
  // because workers on an earlier release send items without them.
  /** The task that keeps this item as a card; null for an item that is only on the canvas. */
  taskId: TaskId.nullable().default(null),
  /** Shown first among the task's cards. */
  pinned: z.boolean().default(false),
  /** The session (agent) that posted the card. */
  sourceSessionId: AgentId.nullable().default(null),
  /** The card this one replaces as a newer version; the old one stays in the task's history. */
  supersedesId: ItemId.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

/** The card fields of an item that belongs to no task. */
export const NOT_A_CARD = {
  taskId: null,
  pinned: false,
  sourceSessionId: null,
  supersedesId: null,
} as const;

export const NoteItem = ItemBase.extend({ kind: z.literal('note'), data: NoteData });
export type NoteItem = z.infer<typeof NoteItem>;

export const AgentItem = ItemBase.extend({ kind: z.literal('agent'), data: AgentItemData });
export type AgentItem = z.infer<typeof AgentItem>;

export const GithubItem = ItemBase.extend({ kind: z.literal('github'), data: GithubData });
export type GithubItem = z.infer<typeof GithubItem>;

export const FileItem = ItemBase.extend({ kind: z.literal('file'), data: FileData });
export type FileItem = z.infer<typeof FileItem>;

export const DiffItem = ItemBase.extend({ kind: z.literal('diff'), data: DiffData });
export type DiffItem = z.infer<typeof DiffItem>;

export const FindingItem = ItemBase.extend({ kind: z.literal('finding'), data: FindingData });
export type FindingItem = z.infer<typeof FindingItem>;

export const ImageItem = ItemBase.extend({ kind: z.literal('image'), data: ImageData });
export type ImageItem = z.infer<typeof ImageItem>;

export const MockupItem = ItemBase.extend({ kind: z.literal('mockup'), data: MockupData });
export type MockupItem = z.infer<typeof MockupItem>;

export const TestResultItem = ItemBase.extend({
  kind: z.literal('test_result'),
  data: TestResultData,
});
export type TestResultItem = z.infer<typeof TestResultItem>;

export const HandoffItem = ItemBase.extend({ kind: z.literal('handoff'), data: HandoffData });
export type HandoffItem = z.infer<typeof HandoffItem>;

export const LinkItem = ItemBase.extend({ kind: z.literal('link'), data: LinkData });
export type LinkItem = z.infer<typeof LinkItem>;

export const PointerItem = ItemBase.extend({ kind: z.literal('pointer'), data: PointerData });
export type PointerItem = z.infer<typeof PointerItem>;

/** A window on a board. `data` is validated by its kind's schema on every read and write. */
export const BoardItem = z.discriminatedUnion('kind', [
  NoteItem,
  AgentItem,
  GithubItem,
  FileItem,
  DiffItem,
  FindingItem,
  ImageItem,
  MockupItem,
  TestResultItem,
  HandoffItem,
  LinkItem,
  PointerItem,
]);
export type BoardItem = z.infer<typeof BoardItem>;

/** An item the canvas shows as a window. */
export type CanvasItem = Extract<BoardItem, { kind: CanvasKind }>;

const CANVAS_KIND_SET: ReadonlySet<string> = new Set(CANVAS_KINDS);

export const isCanvasKind = (kind: string): kind is CanvasKind => CANVAS_KIND_SET.has(kind);

/** Whether the canvas shows the item; card-only kinds are left to the task views. */
export const isCanvasItem = (item: BoardItem): item is CanvasItem => isCanvasKind(item.kind);

export interface ItemKindSpec {
  readonly data: z.ZodType;
  /** Null: new windows of the kind take the size of the `windowSize` setting. */
  readonly defaultSize: Size | null;
  readonly minSize: Size;
  /** Whether a PATCH may change `data`; agent items always point at the same agent. */
  readonly dataEditable: boolean;
}

/** Size fields of the card-only kinds, which have no window: never used for layout. */
const CARD_SPEC = {
  defaultSize: { width: 288, height: 240 },
  minSize: { width: 96, height: 96 },
  dataEditable: true,
} as const;

/** Kind registry. Adding a kind: one entry here, one member in `BoardItem`, one component. */
export const ITEM_KIND_SPECS = {
  note: {
    data: NoteData,
    defaultSize: { width: 192, height: 192 },
    minSize: { width: 96, height: 96 },
    dataEditable: true,
  },
  agent: {
    data: AgentItemData,
    defaultSize: null,
    minSize: { width: 288, height: 240 },
    dataEditable: false,
  },
  github: {
    data: GithubData,
    defaultSize: null,
    minSize: { width: 288, height: 240 },
    dataEditable: true,
  },
  file: {
    data: FileData,
    defaultSize: null,
    minSize: { width: 240, height: 192 },
    dataEditable: true,
  },
  diff: {
    data: DiffData,
    defaultSize: null,
    minSize: { width: 288, height: 240 },
    dataEditable: true,
  },
  finding: { data: FindingData, ...CARD_SPEC },
  image: { data: ImageData, ...CARD_SPEC },
  mockup: { data: MockupData, ...CARD_SPEC },
  test_result: { data: TestResultData, ...CARD_SPEC },
  handoff: { data: HandoffData, ...CARD_SPEC },
  link: { data: LinkData, ...CARD_SPEC },
  pointer: { data: PointerData, ...CARD_SPEC },
} as const satisfies Record<ItemKind, ItemKindSpec>;

export const WINDOW_SIZES = ['small', 'medium', 'large'] as const;
/** The size of new agent, GitHub and file windows; notes keep their own. */
export const WindowSize = z.enum(WINDOW_SIZES);
export type WindowSize = z.infer<typeof WindowSize>;

/** Width and height of each `WindowSize` in grid dots. */
export const WINDOW_SIZE_DOTS: Readonly<Record<WindowSize, Size>> = {
  small: { width: 20, height: 24 },
  medium: { width: 24, height: 32 },
  large: { width: 28, height: 40 },
};

/**
 * The size of a new item of `kind`, in world units, with the `windowSize` setting. A file
 * window is wider by its sidebar, so its code gets the setting's width.
 */
export const defaultItemSize = (kind: ItemKind, windowSize: WindowSize): Size => {
  const fixed: Size | null = ITEM_KIND_SPECS[kind].defaultSize;
  if (fixed) return fixed;
  const dots = WINDOW_SIZE_DOTS[windowSize];
  const sidebar = kind === 'file' ? FILE_SIDEBAR_DEFAULT.width : 0;
  return { width: dots.width * GRID_SIZE + sidebar, height: dots.height * GRID_SIZE };
};

export const NOTE_DEFAULT_DATA: NoteData = { text: '', color: 'yellow' };

/** A new file window shows the project folder. */
export const FILE_DEFAULT_DATA: FileData = { path: '' };

/** Where the item goes on the canvas; a card needs none (x and y default to 0). */
const Placement = {
  x: Coordinate.optional(),
  y: Coordinate.optional(),
  width: Dimension.optional(),
  height: Dimension.optional(),
  z: z.number().int().optional(),
};

/** Makes the item a card of a task. */
const CardFields = {
  taskId: TaskId.nullable().optional(),
  pinned: z.boolean().optional(),
  sourceSessionId: AgentId.nullable().optional(),
  supersedesId: ItemId.nullable().optional(),
};

/**
 * POST /api/boards/:boardId/items. Notes, files and diffs; a GitHub window only as a closed one
 * put back, so it carries all its data. Agent items come with their agent.
 */
export const CreateBoardItemInput = z.discriminatedUnion('kind', [
  z.object({
    id: ItemId,
    kind: z.literal('note'),
    ...Placement,
    ...CardFields,
    data: NoteData.partial().optional(),
  }),
  z.object({
    id: ItemId,
    kind: z.literal('file'),
    ...Placement,
    ...CardFields,
    data: FileData.partial().optional(),
  }),
  z.object({
    id: ItemId,
    kind: z.literal('diff'),
    ...Placement,
    ...CardFields,
    data: DiffData.partial().optional(),
  }),
  z.object({
    id: ItemId,
    kind: z.literal('github'),
    ...Placement,
    ...CardFields,
    data: GithubData,
  }),
]);
export type CreateBoardItemInput = z.infer<typeof CreateBoardItemInput>;

/**
 * PATCH /api/items/:id. Absolute values; `data` is merged into the item's data field by field
 * and the result must satisfy the kind's schema. `taskId` moves a card to another task (or
 * makes a chat's item a task's card).
 */
export const UpdateBoardItemPatch = z
  .strictObject({
    taskId: TaskId.nullable().optional(),
    pinned: z.boolean().optional(),
    x: Coordinate.optional(),
    y: Coordinate.optional(),
    width: Dimension.optional(),
    height: Dimension.optional(),
    z: z.number().int().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateBoardItemPatch = z.infer<typeof UpdateBoardItemPatch>;
