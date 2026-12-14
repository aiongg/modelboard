<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import type { BoardSlotRef, Rect } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import TaskTile from '../molecules/TaskTile.svelte';
  import type { BoardTileSlot } from '../types.ts';
  import { BOARD_GRID_ATTR, BOARD_SLOT_ATTR, boardDrag } from '../../lib/actions/boardDrag.ts';
  import { FLIP_KEY_ATTR, measureFlip, playFlip } from '../../lib/actions/flip.ts';
  import { rectOf } from '../../lib/actions/zoom.ts';
  import { BOARD_COLUMNS } from '../../lib/core/boardGrid.ts';

  /**
   * The board's slots, four portrait tiles to a row. Tiles drag to other slots; the tiles they
   * push along slide to their new places. An empty slot starts a chat there.
   */
  interface Props {
    /** Filled slots, as a drag in progress would leave them. */
    slots: readonly BoardTileSlot[];
    /** How many slots to show, filled or empty. */
    count: number;
    /** The `navKey` of what is being dragged, shown faded where it would land. */
    dragged: string | null;
    onOpen: (slot: BoardTileSlot, from: Rect) => void;
    onUnpin: (slot: BoardTileSlot) => void;
    /** An empty slot was clicked. */
    onNewAt: (index: number, from: Rect) => void;
    /** A dragged tile targets the slot `over` (null: none); called when that changes. */
    onDragMove: (ref: BoardSlotRef, over: number | null) => void;
    /** A tile drag ended over `slot` (null: over no slot, or cancelled). */
    onDragEnd: (ref: BoardSlotRef, slot: number | null) => void;
  }

  let { slots, count, dragged, onOpen, onUnpin, onNewAt, onDragMove, onDragEnd }: Props = $props();

  const positions = $derived.by(() => {
    const filled = new Set(slots.map((s) => s.index));
    return Array.from({ length: count }, (_, index) => ({ index, filled: filled.has(index) }));
  });

  const area = (index: number) =>
    `grid-row: ${String(Math.floor(index / BOARD_COLUMNS) + 1)}; grid-column: ${String((index % BOARD_COLUMNS) + 1)}`;

  // One attachment per tile for its life, so a drag outlives the re-renders it causes.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- attachment cache, not state
  const drags = new Map<string, Attachment<HTMLElement>>();
  const dragOf = (slot: BoardTileSlot): Attachment<HTMLElement> => {
    let drag = drags.get(slot.id);
    if (!drag) {
      const ref = slot.ref;
      drag = boardDrag({
        lift: true,
        payload: () => ({ ref, label: '' }),
        onOver: (_payload, slot) => {
          onDragMove(ref, slot);
        },
        onEnd: (_payload, end) => {
          onDragEnd(ref, end.cancelled ? null : end.slot);
        },
      });
      drags.set(slot.id, drag);
    }
    return drag;
  };

  // Moves animate: measure before the DOM changes, play after.
  let grid = $state<HTMLElement | undefined>();
  let before: ReturnType<typeof measureFlip> | null = null;
  /** What the layout depends on; the effects below run when it changes. */
  const layout = $derived({ slots, count, dragged });
  $effect.pre(() => {
    if (grid && layout.count > 0) before = measureFlip(grid);
  });
  $effect(() => {
    if (layout.count < 0) return;
    untrack(() => {
      if (grid && before) playFlip(grid, before);
      before = null;
    });
  });
</script>

<div class="grid" class:dragging={dragged !== null} bind:this={grid} {...{ [BOARD_GRID_ATTR]: '' }}>
  <!--
    Drops land on these fixed positions, never on the tiles above them: tiles slide while a drag
    goes on, and let the pointer through to the positions meanwhile. In the gaps between them a
    drag keeps the slot it was over.
  -->
  {#each positions as { index, filled } (index)}
    {#if filled}
      <div class="target" style={area(index)} {...{ [BOARD_SLOT_ATTR]: String(index) }}></div>
    {:else}
      <button
        type="button"
        class="slot"
        style={area(index)}
        aria-label="Start a chat here"
        title="Start a chat here"
        {...{ [BOARD_SLOT_ATTR]: String(index) }}
        onclick={(event) => {
          onNewAt(index, rectOf(event.currentTarget));
        }}
      >
        <Icon icon={Plus} size={18} />
      </button>
    {/if}
  {/each}
  {#each slots as slot (slot.id)}
    <div class="cell" style={area(slot.index)} {...{ [FLIP_KEY_ATTR]: slot.id }}>
      <TaskTile
        tile={slot.tile}
        placeholder={slot.id === dragged}
        drag={dragOf(slot)}
        onOpen={() => {
          const cell = grid?.querySelector(`[${FLIP_KEY_ATTR}="${CSS.escape(slot.id)}"]`);
          if (cell) onOpen(slot, rectOf(cell));
        }}
        onUnpin={() => {
          onUnpin(slot);
        }}
      />
    </div>
  {/each}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 248px));
    grid-auto-rows: auto;
    justify-content: center;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-4) var(--space-6);
  }

  .slot,
  .target,
  .cell {
    aspect-ratio: 4 / 5;
    min-width: 0;
    border-radius: var(--radius-md);
  }

  .slot {
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px dashed var(--color-border);
    background: transparent;
    color: transparent;
    cursor: pointer;
    transition:
      border-color var(--duration-fast) var(--ease-out),
      color var(--duration-fast) var(--ease-out),
      background var(--duration-fast) var(--ease-out);
  }

  .grid:not(.dragging) .slot:hover,
  .slot:focus-visible {
    border-color: var(--color-border-strong);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
  }

  .slot:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }

  .grid.dragging .cell {
    pointer-events: none;
  }
</style>
