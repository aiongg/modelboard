import type {
  AgentId,
  BoardItem,
  FileSelection,
  ItemId,
  ItemKind,
  NoteColor,
  Size,
} from '@modelboard/shared';
import type { Component } from 'svelte';
import type { GithubView } from '../lib/state/githubStore.svelte.ts';
import type {
  AgentChatActions,
  AgentChatData,
  FileSource,
  ItemChipView,
  ToolDefinition,
  WindowControls,
} from '../components/types.ts';

/** Board-wide data and actions every item view may use; supplied by the workspace page. */
export interface BoardItemContext {
  /** Small screens: windows are read-only previews that open full screen. */
  readonly compact: boolean;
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
  readonly files: FileSource;
  /** The workspace folder's name. */
  readonly workspaceName: string;
  /** Shows another file or folder in a file window. */
  readonly onFileNavigate: (id: ItemId, path: string) => void;
  /** Sets or clears the lines picked in a file window. */
  readonly onFileSelect: (id: ItemId, selection: FileSelection | null) => void;
  readonly onDelete: (id: ItemId) => void;
  /** What GitHub last said about these issues and PRs. */
  readonly github: (repo: string, items: readonly number[]) => GithubView;
  readonly onGithubRefresh: (repo: string, items: readonly number[]) => void;
  readonly onGithubItems: (id: ItemId, items: number[]) => void;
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
   * over the window while the board is zoomed out too far to read it.
   */
  readonly card: Component<ItemViewProps<ItemOfKind<K>>>;
  readonly defaultSize: Size;
  readonly minSize: Size;
  /** The tool-rail button that creates this kind, if any. */
  readonly tool: ToolDefinition<K> | null;
}
