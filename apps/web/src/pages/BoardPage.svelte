<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import type { BoardSlotRef, Rect } from '@modelboard/shared';
  import Button from '../components/atoms/Button.svelte';
  import Icon from '../components/atoms/Icon.svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import Kbd from '../components/atoms/Kbd.svelte';
  import BoardGrid from '../components/organisms/BoardGrid.svelte';
  import type { BoardTileSlot } from '../components/types.ts';
  import { BOARD_SCROLL_ATTR } from '../lib/actions/boardDrag.ts';
  import { zoomBack } from '../lib/actions/zoom.ts';
  import { draggedSlots, shownSlotCount, type BoardDragState } from '../lib/core/boardGrid.ts';
  import { chatViewPath, settingsPath, taskPath } from '../lib/routing/routes.ts';
  import {
    getBoardSlotsStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import { zoomHandoff } from '../lib/state/zoomHandoff.ts';
  import { boardTileSlots } from './boardTiles.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { TaskNavViews } from './taskNavViews.ts';

  /** The board: the owner's pinned tasks and chats, across projects. */
  interface Props {
    /** A side-nav row dragged over the board. */
    incoming: BoardDragState | null;
    /** Focuses the side nav's search, opening the nav if needed. */
    onSearch: () => void;
    /** Starts a chat, pinned to the slot `at.slot` if given, and opens it. */
    onNew: (at?: { readonly slot: number; readonly from: Rect }) => void;
    /** Text of the search shortcut, e.g. "/". */
    searchHint?: string | undefined;
    onChrome: SetPageChrome;
  }

  let { incoming, onSearch, onNew, searchHint, onChrome }: Props = $props();

  const router = getRouter();
  const tasks = getTasksStore();
  const slots = getBoardSlotsStore();
  const views = new TaskNavViews(tasks, getProjectsStore(), slots);

  /** The task or chat view the board was opened from, to zoom back to. */
  const returnFrom = zoomHandoff.takeReturn();

  /** A tile being dragged to another slot. */
  let moving = $state.raw<BoardDragState | null>(null);
  const drag = $derived(moving ?? incoming);

  const rows = $derived(new Map(views.listed(null).map((r) => [r.view.id, r.view])));
  const shown = $derived(draggedSlots(slots.slots, drag));
  const tiles = $derived(boardTileSlots(shown, rows, tasks, Date.now()));
  const count = $derived(shownSlotCount(shown));
  const dragged = $derived(drag ? navKey(drag.ref.kind, drag.ref.id) : null);

  const pathOf = (ref: BoardSlotRef) =>
    ref.kind === 'task' ? taskPath(ref.id) : chatViewPath(ref.id);

  function open(slot: BoardTileSlot, from: Rect) {
    zoomHandoff.open(slot.id, from);
    router.navigate(pathOf(slot.ref));
  }

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });
</script>

{#snippet header()}
  <div class="bar">
    <h1 class="title">Board</h1>
    <div class="actions">
      <button type="button" class="search" onclick={onSearch}>
        <Icon icon={Search} size={16} />
        <span>Search</span>
        {#if searchHint}<span class="hint"><Kbd keys={searchHint} /></span>{/if}
      </button>
      <Button
        variant="outline"
        onclick={() => {
          onNew();
        }}
      >
        <Icon icon={Plus} size={16} />New
      </Button>
      <IconButton
        icon={Settings}
        label="Settings"
        size="sm"
        onclick={() => {
          router.navigate(settingsPath(null));
        }}
      />
    </div>
  </div>
{/snippet}

<svelte:head>
  <title>Board · Modelboard</title>
</svelte:head>

<div class="scroll" {...{ [BOARD_SCROLL_ATTR]: '' }} {@attach zoomBack(returnFrom)}>
  <BoardGrid
    slots={tiles}
    {count}
    {dragged}
    onOpen={open}
    onUnpin={(slot: BoardTileSlot) => {
      slots.remove(slot.ref);
    }}
    onNewAt={(index: number, from: Rect) => {
      onNew({ slot: index, from });
    }}
    onDragMove={(ref: BoardSlotRef, over: number | null) => {
      moving = { ref, over };
    }}
    onDragEnd={(ref: BoardSlotRef, slot: number | null) => {
      moving = null;
      if (slot !== null && slots.slotOf(ref) !== slot) slots.place(ref, slot);
    }}
  />
</div>

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: 0 var(--space-3) 0 var(--space-4);
  }

  .title {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-left: auto;
  }

  .search {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    width: 200px;
    height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-sm);
    cursor: text;
  }

  .search:hover {
    border-color: var(--color-border-strong);
  }

  .hint {
    margin-left: auto;
  }

  .scroll {
    height: 100%;
    overflow-y: auto;
  }
</style>
