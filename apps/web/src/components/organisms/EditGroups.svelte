<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import type { FolderId, FolderNode } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import {
    boardDrag,
    DRAG_SCROLL_ATTR,
    type DragPayload,
    type DragPoint,
  } from '../../lib/actions/boardDrag.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import type { GroupNodeView } from '../types.ts';

  interface Props {
    /** Top-level folders, with what they hold. */
    groups: readonly GroupNodeView[];
    /** Projects in no folder. */
    ungrouped: readonly GroupNodeView[];
    /** Small screens: finger-sized rows, and no room kept for the side nav toggle. */
    compact?: boolean;
    /** Adds a folder first among the groups and returns it. */
    onNewFolder: () => FolderId;
    /** Renames the folder; the name is not empty. */
    onRename: (id: FolderId, name: string) => void;
    onDelete: (id: FolderId, name: string) => void;
    /** False for a folder into itself or its own subfolder. */
    canMove: (node: FolderNode, parentId: FolderId | null) => boolean;
    /** Puts `node` in `parentId` (null: no folder) before `before`, or last. */
    onMove: (node: FolderNode, parentId: FolderId | null, before: FolderNode | null) => void;
    /** Swaps `node` with its previous (-1) or next (1) sibling. */
    onShift: (node: FolderNode, dir: -1 | 1) => void;
    /** The name being typed for a folder, kept across reloads; null when none is. */
    nameDraft: (id: FolderId) => string | null;
    onNameDraft: (id: FolderId, text: string) => void;
    onClearNameDraft: (id: FolderId) => void;
    onDone: () => void;
  }

  let {
    groups,
    ungrouped,
    compact = false,
    onNewFolder,
    onRename,
    onDelete,
    canMove,
    onMove,
    onShift,
    nameDraft,
    onNameDraft,
    onClearNameDraft,
    onDone,
  }: Props = $props();

  /** Marks a row a drag can drop on; the value is the row's key, or `ungrouped`. */
  const DROP_ATTR = 'data-groups-drop';
  const UNGROUPED = 'ungrouped';

  interface NodeRow {
    readonly kind: 'node';
    readonly key: string;
    readonly node: GroupNodeView;
    readonly depth: number;
    /** The folder it is in; null at the top level. */
    readonly parentId: FolderId | null;
  }
  type Row = NodeRow | { readonly kind: 'ungrouped'; readonly key: string };

  const keyOf = (node: GroupNodeView | FolderNode): string => `${node.kind}:${node.id}`;

  const nodeOf = (node: GroupNodeView): FolderNode =>
    node.kind === 'folder' ? { kind: 'folder', id: node.id } : { kind: 'project', id: node.id };

  const flatten = (
    nodes: readonly GroupNodeView[],
    depth: number,
    parentId: FolderId | null,
  ): NodeRow[] =>
    nodes.flatMap((node) => [
      { kind: 'node', key: keyOf(node), node, depth, parentId } as const,
      ...(node.kind === 'folder' ? flatten(node.children, depth + 1, node.id) : []),
    ]);

  // One list, so a row keeps its element (and a drag its handle) wherever it moves.
  const rows: readonly Row[] = $derived([
    ...flatten(groups, 0, null),
    { kind: 'ungrouped', key: UNGROUPED },
    ...ungrouped.map((node): NodeRow => ({
      kind: 'node',
      key: keyOf(node),
      node,
      depth: 1,
      parentId: null,
    })),
  ]);

  const nodeRows = $derived(new Map(rows.flatMap((r) => (r.kind === 'node' ? [[r.key, r]] : []))));

  /** The row picked up by a tap on its handle, waiting for where it goes. */
  let picked = $state<FolderNode | null>(null);
  /** The picked node while its row is still there. */
  const picking = $derived(picked && nodeRows.has(keyOf(picked)) ? picked : null);

  /** The folder whose name field is open. */
  let renaming = $state<FolderId | null>(null);

  /** The row being dragged, and the row it would drop on. */
  let dragging = $state<string | null>(null);
  let dropOn = $state<string | null>(null);

  // A name still being typed when the page was left opens its field again, once its folder
  // shows (the tree may load after the page).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- folders looked at, not state
  const checked = new Set<FolderId>();
  $effect(() => {
    for (const row of rows) {
      if (row.kind !== 'node' || row.node.kind !== 'folder' || checked.has(row.node.id)) continue;
      const id = row.node.id;
      checked.add(id);
      if (untrack(() => renaming === null && nameDraft(id) !== null)) renaming = id;
    }
  });

  function newFolder() {
    picked = null;
    renaming = onNewFolder();
    // Focus inside the tap, so a phone opens its keyboard.
    flushSync();
  }

  function startRename(id: FolderId) {
    renaming = id;
    flushSync();
  }

  function commitRename(id: FolderId, current: string, text: string) {
    if (renaming !== id) return;
    renaming = null;
    const name = text.trim();
    if (name === '' || name === current) onClearNameDraft(id);
    else onRename(id, name);
  }

  function cancelRename(id: FolderId) {
    renaming = null;
    onClearNameDraft(id);
  }

  const focusName: Attachment<HTMLInputElement> = (input) => {
    input.focus();
    input.select();
  };

  function togglePick(node: FolderNode) {
    picked = picking && keyOf(picking) === keyOf(node) ? null : node;
  }

  function moveHere(parentId: FolderId | null) {
    const node = picking;
    picked = null;
    if (node) onMove(node, parentId, null);
  }

  /** Where `row` dropped at `point` goes; null over nothing it can go into. */
  function dropAt(
    row: NodeRow,
    point: DragPoint,
  ): { key: string; parentId: FolderId | null; before: FolderNode | null } | null {
    const hit = document.elementFromPoint(point.x, point.y)?.closest(`[${DROP_ATTR}]`);
    const key = hit?.getAttribute(DROP_ATTR);
    if (!key || key === row.key) return null;
    const node = nodeOf(row.node);
    if (key === UNGROUPED) return { key, parentId: null, before: null };
    const target = nodeRows.get(key);
    if (!target) return null;
    if (target.node.kind === 'folder') {
      return canMove(node, target.node.id) ? { key, parentId: target.node.id, before: null } : null;
    }
    // A folder among the ungrouped projects would be a group, not where it was dropped.
    if (node.kind === 'folder' && target.parentId === null) return null;
    return canMove(node, target.parentId)
      ? { key, parentId: target.parentId, before: nodeOf(target.node) }
      : null;
  }

  // One attachment per handle for its life, so a drag outlives the re-renders it causes.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- attachment cache, not state
  const handles = new Map<string, Handle>();

  interface Handle {
    row: NodeRow;
    readonly attach: Attachment<HTMLElement>;
  }

  function dragHandle(row: NodeRow): Attachment<HTMLElement> {
    const known = handles.get(row.key);
    if (known) {
      known.row = row;
      return known.attach;
    }
    const entry: Handle = {
      row,
      attach: boardDrag<DragPayload>({
        handle: true,
        payload: () => ({ label: entry.row.node.name }),
        onStart: () => {
          picked = null;
          dragging = entry.row.key;
        },
        onMove: (_, point) => {
          dropOn = dropAt(entry.row, point)?.key ?? null;
        },
        onEnd: (_, end) => {
          dragging = null;
          dropOn = null;
          const drop = end.cancelled ? null : dropAt(entry.row, end.point);
          if (drop) onMove(nodeOf(entry.row.node), drop.parentId, drop.before);
        },
      }),
    };
    handles.set(row.key, entry);
    return entry.attach;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || picking === null) return;
    event.preventDefault();
    picked = null;
  }
</script>

{#snippet pickedTools(node: FolderNode)}
  <IconButton
    icon={ArrowUp}
    label="Move up"
    size="sm"
    onclick={() => {
      onShift(node, -1);
    }}
  />
  <IconButton
    icon={ArrowDown}
    label="Move down"
    size="sm"
    onclick={() => {
      onShift(node, 1);
    }}
  />
  <IconButton
    icon={X}
    label="Cancel"
    size="sm"
    onclick={() => {
      picked = null;
    }}
  />
{/snippet}

{#snippet moveHereButton(parentId: FolderId | null, name: string)}
  <button
    type="button"
    class="move-here"
    aria-label="Move into {name}"
    onclick={() => {
      moveHere(parentId);
    }}
  >
    Move here
  </button>
{/snippet}

{#snippet nodeRow(row: NodeRow)}
  {@const node = row.node}
  {@const isPicked = picking !== null && keyOf(picking) === row.key}
  {@const target =
    picking !== null && !isPicked && node.kind === 'folder' && canMove(picking, node.id)}
  <div
    class="row"
    class:folder={node.kind === 'folder'}
    class:picked={isPicked}
    class:lifted={dragging === row.key}
    class:drop-on={dropOn === row.key}
    style:--depth={row.depth}
    {...{ [DROP_ATTR]: row.key }}
  >
    <button
      type="button"
      class="handle"
      aria-label="Move {node.name}"
      aria-pressed={isPicked}
      title="Drag, or tap and then tap where it goes"
      onclick={() => {
        togglePick(nodeOf(node));
      }}
      {@attach dragHandle(row)}
    >
      <Icon icon={GripVertical} size={16} />
    </button>
    {#if node.kind === 'folder'}
      <span class="folder-icon"><Icon icon={Folder} size={16} /></span>
      {#if renaming === node.id}
        <input
          class="name-input"
          value={nameDraft(node.id) ?? node.name}
          aria-label="Folder name"
          maxlength="80"
          autocomplete="off"
          enterkeyhint="done"
          oninput={(event) => {
            onNameDraft(node.id, event.currentTarget.value);
          }}
          onkeydown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitRename(node.id, node.name, event.currentTarget.value);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              cancelRename(node.id);
            }
          }}
          onblur={(event) => {
            commitRename(node.id, node.name, event.currentTarget.value);
          }}
          {@attach focusName}
        />
      {:else}
        <span class="name">{node.name}</span>
      {/if}
      {#if isPicked}
        {@render pickedTools(nodeOf(node))}
      {:else if target}
        {@render moveHereButton(node.id, node.name)}
      {:else if picking === null && renaming !== node.id}
        <IconButton
          icon={Pencil}
          label="Rename {node.name}"
          size="sm"
          onclick={() => {
            startRename(node.id);
          }}
        />
        <IconButton
          icon={Trash2}
          label="Delete {node.name}"
          size="sm"
          onclick={() => {
            onDelete(node.id, node.name);
          }}
        />
      {/if}
    {:else}
      <ProjectKey projectKey={node.projectKey} color={node.color} path={null} />
      <span class="name">{node.name}</span>
      {#if node.machineName}<span class="machine">{node.machineName}</span>{/if}
      {#if isPicked}{@render pickedTools(nodeOf(node))}{/if}
    {/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<nav class="edit" class:compact aria-label="Edit groups" onkeydown={onKeydown}>
  <div class="top">
    {#if !compact}
      <!-- The shell's side nav toggle sits in this space. -->
      <span class="toggle-space"></span>
    {/if}
    <h1 class="title">Edit groups</h1>
    <Button variant="outline" aria-label="New folder" onclick={newFolder}>
      <Icon icon={FolderPlus} size={16} />
      <span class="button-label">New folder</span>
    </Button>
    <Button variant="primary" onclick={onDone}>Done</Button>
  </div>
  <p class="hint">
    Drag a row by its handle, or tap the handle and then tap where it goes. Top-level folders are
    your groups. Deleting a folder moves what was in it up one level.
  </p>
  <div class="rows" {...{ [DRAG_SCROLL_ATTR]: '' }}>
    {#each rows as row (row.key)}
      {#if row.kind === 'node'}
        {@render nodeRow(row)}
      {:else}
        {#if groups.length === 0}
          <p class="empty">No folders yet. Folders you make here become your groups.</p>
        {/if}
        <div
          class="row folder ungrouped"
          class:drop-on={dropOn === UNGROUPED}
          style:--depth={0}
          {...{ [DROP_ATTR]: UNGROUPED }}
        >
          <span class="folder-icon"><Icon icon={Folder} size={16} /></span>
          <span class="name">Ungrouped</span>
          {#if picking !== null}{@render moveHereButton(null, 'Ungrouped')}{/if}
        </div>
      {/if}
    {/each}
  </div>
</nav>

<style>
  .edit {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .top {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    height: var(--header-height);
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .compact {
    --touch-min: 44px;
  }

  .compact .top {
    padding: 0 var(--space-3);
  }

  .toggle-space {
    flex: none;
    width: var(--control-size-sm);
  }

  .title {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* A narrow side nav keeps the icon only. */
  @container (width < 300px) {
    .button-label {
      display: none;
    }
  }

  .hint {
    flex: none;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .rows {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-1) var(--space-2) calc(var(--space-4) + var(--safe-bottom));
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 32px;
    padding: 2px var(--space-2) 2px calc(var(--space-1) + var(--depth) * var(--space-4));
    border-radius: var(--radius-sm);
    color: var(--color-ink);
    font-size: var(--text-chat);
  }

  .compact .row {
    min-height: 48px;
  }

  .row.picked {
    background: var(--color-accent-soft);
    box-shadow: inset 0 0 0 1.5px var(--color-accent);
  }

  .row.drop-on {
    box-shadow: inset 0 0 0 2px var(--color-accent);
  }

  .row.lifted {
    opacity: 0.35;
  }

  .ungrouped {
    margin-top: var(--space-2);
    padding-left: calc(var(--space-1) + var(--control-size-sm) + var(--space-2));
  }

  .ungrouped .name {
    color: var(--color-ink-muted);
    font-style: italic;
  }

  .handle {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: var(--control-size-sm);
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    cursor: grab;
    /* A finger on the handle drags the row instead of scrolling the list. */
    touch-action: none;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .compact .handle {
    width: 40px;
    height: 44px;
    margin-left: calc(-1 * var(--space-2));
  }

  .handle:hover {
    background: var(--color-surface-hover);
  }

  .row.picked .handle {
    color: var(--color-accent);
  }

  .folder-icon {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .folder .name {
    font-weight: var(--weight-medium);
  }

  .name-input {
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-accent);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    outline: none;
  }

  .compact .name-input {
    height: 36px;
  }

  .machine {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
  }

  .move-here {
    flex: none;
    min-height: 26px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .compact .move-here {
    min-height: 36px;
  }

  .move-here:hover {
    background: var(--color-accent-hover);
  }

  .empty {
    margin: var(--space-2) 0 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
  }
</style>
