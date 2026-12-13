import Bot from '@lucide/svelte/icons/bot';
import FileDiff from '@lucide/svelte/icons/file-diff';
import FileCode from '@lucide/svelte/icons/file-code';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import { ITEM_KIND_SPECS, type CanvasItem, type CanvasKind } from '@modelboard/shared';
import type { Component } from 'svelte';
import type { ToolDefinition } from '../components/types.ts';
import AgentCard from './AgentCard.svelte';
import AgentView from './AgentView.svelte';
import DiffCard from './DiffCard.svelte';
import DiffView from './DiffView.svelte';
import FileCard from './FileCard.svelte';
import GithubCard from './GithubCard.svelte';
import NoteCard from './NoteCard.svelte';
import FileView from './FileView.svelte';
import GithubView from './GithubView.svelte';
import NoteView from './NoteView.svelte';
import type { ItemKindEntry, ItemViewProps } from './types.ts';

/**
 * Kind registry: kind → view, minimum size (from the shared specs) and tool. Adding a kind is one
 * entry here plus its view, next to the shared registry entry.
 */
export const BOARD_ITEM_KINDS: { readonly [K in CanvasKind]: ItemKindEntry<K> } = {
  agent: {
    view: AgentView,
    card: AgentCard,
    minSize: ITEM_KIND_SPECS.agent.minSize,
    tool: { id: 'agent', label: 'Agent', icon: Bot, shortcut: 'newAgent', variant: 'primary' },
  },
  github: {
    view: GithubView,
    card: GithubCard,
    minSize: ITEM_KIND_SPECS.github.minSize,
    // Agents create these; there is no button.
    tool: null,
  },
  note: {
    view: NoteView,
    card: NoteCard,
    minSize: ITEM_KIND_SPECS.note.minSize,
    tool: { id: 'note', label: 'Note', icon: StickyNote, shortcut: 'newNote' },
  },
  file: {
    view: FileView,
    card: FileCard,
    minSize: ITEM_KIND_SPECS.file.minSize,
    tool: { id: 'file', label: 'File', icon: FileCode, shortcut: 'newFile' },
  },
  diff: {
    view: DiffView,
    card: DiffCard,
    minSize: ITEM_KIND_SPECS.diff.minSize,
    tool: { id: 'diff', label: 'Diff', icon: FileDiff, shortcut: 'newDiff' },
  },
};

/** The tool rail, top to bottom: Agent first, set apart, then the rest. */
export const BOARD_TOOLS: readonly ToolDefinition<CanvasKind>[] = (
  ['agent', 'note', 'file', 'diff'] as const
)
  .map((kind) => BOARD_ITEM_KINDS[kind].tool)
  .filter((tool) => tool !== null);

/** The view for an item. Each view takes only its own kind, which `item.kind` guarantees. */
export const itemView = (item: CanvasItem): Component<ItemViewProps<CanvasItem>> =>
  BOARD_ITEM_KINDS[item.kind].view as Component<ItemViewProps<CanvasItem>>;

/** The overview card for an item. */
export const itemCard = (item: CanvasItem): Component<ItemViewProps<CanvasItem>> =>
  BOARD_ITEM_KINDS[item.kind].card as Component<ItemViewProps<CanvasItem>>;
