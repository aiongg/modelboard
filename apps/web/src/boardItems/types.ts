import type {
  AgentId,
  BoardItem,
  DiffData,
  FileSelection,
  FileSidebar,
  ItemId,
  ItemKind,
  NoteColor,
  Size,
} from '@modelboard/shared';
import type { Component } from 'svelte';
import type { BoardLevel } from '../lib/core/boardLevels.ts';
import type {
  GithubDetailView,
  GithubDiffAccess,
  GithubSummaryAccess,
  GithubView,
} from '../lib/state/githubStore.svelte.ts';
import type {
  AgentChatActions,
  AgentChatData,
  DiffWindowView,
  ItemChipView,
  ToolDefinition,
  WindowControls,
  WorkspaceFilesActions,
  WorkspaceFilesData,
} from '../components/types.ts';

/** Board-wide data and actions every item view may use; supplied by the workspace page. */
export interface BoardItemContext {
  /** Small screens: windows are read-only previews that open full screen. */
  readonly compact: boolean;
  /** Large screens' level, which decides what cards show; null on small screens. */
  readonly level: BoardLevel | null;
  readonly agentChat: (id: AgentId) => AgentChatData;
  readonly agentActions: (id: AgentId) => AgentChatActions;
  /** Opens the item full screen (compact layout). */
  readonly onOpenItem: (id: ItemId) => void;
  /** The item whose text should take focus when it mounts (a fresh note). */
  readonly autoFocusId: ItemId | null;
  /** The chip for the agent a note came from, or null when that agent has no window here. */
  readonly sourceAgentChip: (id: AgentId) => ItemChipView | null;
  /** Pans to the agent's window and raises it. */
  readonly onFocusAgent: (id: AgentId) => void;
  readonly onNoteText: (id: ItemId, text: string) => void;
  readonly onNoteCommit: (id: ItemId) => void;
  readonly onNoteColor: (id: ItemId, color: NoteColor) => void;
  /** The workspace's files, for file windows. */
  readonly files: WorkspaceFilesData;
  readonly fileActions: WorkspaceFilesActions;
  /** The workspace folder's name. */
  readonly workspaceName: string;
  /** Shows another file (at a line, or none) or folder in a file window. */
  readonly onFileNavigate: (id: ItemId, path: string, line: number | null) => void;
  /** Saves a file window's sidebar width and whether it shows. */
  readonly onFileSidebar: (id: ItemId, sidebar: FileSidebar) => void;
  /**
   * Makes a file window's viewer `target` px wide (it is `viewer` px now), keeping its left edge.
   * Null on large screens, where slots decide window sizes.
   */
  readonly onFileFitWidth: ((id: ItemId, target: number, viewer: number) => void) | null;
  /** Marks a new file window's first fit as done. */
  readonly onFileFitDone: (id: ItemId) => void;
  /** The most columns of code that fit width makes room for; null for no limit. */
  readonly codeColumns: number | null;
  /** Opens `path` in a new file window beside the window `id`. */
  readonly onFileOpenInNewWindow: (id: ItemId, path: string, line: number | null) => void;
  /** Opens a diff window on the working tree's change to `path`, beside the file window `id`. */
  readonly onFileOpenDiff: (id: ItemId, path: string) => void;
  /** Sets or clears the lines picked in a file window. */
  readonly onFileSelect: (id: ItemId, selection: FileSelection | null) => void;
  /** What a diff window on `data` shows. */
  readonly diffView: (data: DiffData) => DiffWindowView;
  /** Reads a diff window's changed files and, with `detail`, its open file and the branches. */
  readonly onDiffLoad: (data: DiffData, detail: boolean) => void;
  /** Changes what a diff window compares or which file it shows. */
  readonly onDiffChange: (id: ItemId, change: Partial<DiffData>) => void;
  /** Shows a file of the diff window's workspace in a file window beside it. */
  readonly onDiffOpenFile: (id: ItemId, path: string) => void;
  readonly onDelete: (id: ItemId) => void;
  /** What GitHub last said about these issues and PRs. */
  readonly github: (repo: string, items: readonly number[]) => GithubView;
  readonly onGithubRefresh: (repo: string, items: readonly number[]) => void;
  /** The comments, reviews and checks of one issue or PR, once loaded. */
  readonly githubDetail: (repo: string, number: number) => GithubDetailView;
  /** Loads them, again once `updatedAt` from the list changes. */
  readonly onGithubDetailLoad: (repo: string, number: number, updatedAt: string | null) => void;
  /** Pull requests' changed files and diffs in `repo`, for the Files tab. */
  readonly githubDiff: (repo: string) => GithubDiffAccess;
  /** AI summaries of the issues and PRs in `repo`. */
  readonly githubSummaries: (repo: string) => GithubSummaryAccess;
  readonly onGithubItems: (id: ItemId, items: number[]) => void;
  readonly onGithubTitle: (id: ItemId, title: string) => void;
}

export type ItemOfKind<K extends ItemKind> = Extract<BoardItem, { kind: K }>;

export interface ItemViewProps<I extends BoardItem> {
  readonly item: I;
  readonly controls: WindowControls;
  readonly ctx: BoardItemContext;
}

/** Everything the web app knows about one item kind. */
export interface ItemKindEntry<K extends ItemKind> {
  /** Renders the window content inside a `BoardWindow`. */
  readonly view: Component<ItemViewProps<ItemOfKind<K>>>;
  /**
   * The item's read-only preview: small screens show it in place of the window, large screens
   * over the window at the Scan level.
   */
  readonly card: Component<ItemViewProps<ItemOfKind<K>>>;
  readonly minSize: Size;
  /** The tool-rail button that creates this kind, if any. */
  readonly tool: ToolDefinition<K> | null;
}
