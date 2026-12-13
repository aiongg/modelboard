<script lang="ts">
  import { BOARD_SLOTS_MAX, sameSlotRef } from '@modelboard/shared';
  import BoardPlaceholder from '../components/organisms/BoardPlaceholder.svelte';
  import type { NavItemView } from '../components/types.ts';
  import { getBoardSlotsStore, getProjectsStore, getTasksStore } from '../lib/state/context.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { TaskNavViews } from './taskNavViews.ts';

  /** The board: the owner's pinned tasks and chats. A first version the board track replaces. */
  interface Props {
    /** The slot a row dragged from the side nav is over. */
    dropIndex: number | null;
    onOpen: (item: NavItemView) => void;
    onChrome: SetPageChrome;
  }

  let { dropIndex, onOpen, onChrome }: Props = $props();

  const tasks = getTasksStore();
  const slots = getBoardSlotsStore();
  const views = new TaskNavViews(tasks, getProjectsStore(), slots);

  const COLUMNS = 4;

  const cells = $derived.by(() => {
    const listed = views.listed(null).map((r) => r.view);
    const last = slots.slots.reduce((max, s) => Math.max(max, s.index), -1);
    const count = Math.min(BOARD_SLOTS_MAX, (Math.floor((last + 1) / COLUMNS) + 1) * COLUMNS);
    const cells: (NavItemView | null)[] = Array.from({ length: count }, () => null);
    for (const slot of slots.slots) {
      const item = listed.find((v) => sameSlotRef(v.ref, slot.ref));
      if (item && slot.index < count) cells[slot.index] = item;
    }
    return cells;
  });

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });
</script>

{#snippet header()}
  <h1 class="title">Board</h1>
{/snippet}

<svelte:head>
  <title>Board · Modelboard</title>
</svelte:head>

<div class="scroll">
  <BoardPlaceholder slots={cells} {dropIndex} {onOpen} />
</div>

<style>
  .title {
    margin: 0;
    padding: 0 var(--space-4);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .scroll {
    height: 100%;
    overflow-y: auto;
  }
</style>
