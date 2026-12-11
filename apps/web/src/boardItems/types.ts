import type { Agent, AgentId, BoardItem, ItemId, ItemKind, Size } from '@modelboard/shared';
import type { Component } from 'svelte';
import type { ToolDefinition, WindowControls } from '../components/types.ts';

/** Board-wide data and actions every item view may use; supplied by the workspace page. */
export interface BoardItemContext {
  readonly agent: (id: AgentId) => Agent | undefined;
  /** Display name of a model id. */
  readonly modelName: (id: string) => string;
  /** The item whose text should take focus when it mounts (a fresh note). */
  readonly autoFocusId: ItemId | null;
  readonly onNoteText: (id: ItemId, text: string) => void;
  readonly onNoteCommit: (id: ItemId) => void;
  readonly onDelete: (id: ItemId) => void;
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
  readonly defaultSize: Size;
  readonly minSize: Size;
  /** The tool-rail button that creates this kind, if any. */
  readonly tool: ToolDefinition<K> | null;
}
