<script lang="ts">
  import BoardRow from '../molecules/BoardRow.svelte';
  import type { BoardTileSlot, LoadedTileSlot } from '../types.ts';

  /** A phone's board: the pinned tasks and chats as one column, in the board's reading order. */
  interface Props {
    /** Filled slots in reading order; those not known here are left out. */
    slots: readonly LoadedTileSlot[];
    onOpen: (slot: BoardTileSlot) => void;
  }

  let { slots, onOpen }: Props = $props();
</script>

<section class="board" aria-label="Board">
  {#each slots as slot (slot.id)}
    <BoardRow
      tile={slot.tile}
      onOpen={() => {
        onOpen(slot);
      }}
    />
  {:else}
    <p class="empty">Nothing pinned yet. Open a task or chat and tap its pin to keep it here.</p>
  {/each}
</section>

<style>
  .board {
    display: flex;
    flex-direction: column;
    padding-bottom: var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .empty {
    margin: 0;
    padding: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
