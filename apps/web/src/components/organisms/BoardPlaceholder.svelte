<script lang="ts">
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';
  import type { NavItemView } from '../types.ts';
  import { BOARD_SLOT_ATTR } from '../../lib/actions/boardDrag.ts';

  /**
   * The board's slots as plain cards, four to a row, each a drop target for dragged rows. A
   * stand-in until the board's own grid replaces it.
   */
  interface Props {
    /** Every slot up to one empty row past the last filled one; null for an empty slot. */
    slots: readonly (NavItemView | null)[];
    /** The slot a drag is over. */
    dropIndex: number | null;
    onOpen: (item: NavItemView) => void;
  }

  let { slots, dropIndex, onOpen }: Props = $props();
</script>

<div class="grid">
  {#each slots as item, index (item?.id ?? `empty-${String(index)}`)}
    <div class="slot" class:drop={dropIndex === index} {...{ [BOARD_SLOT_ATTR]: String(index) }}>
      {#if item}
        <button
          type="button"
          class="tile"
          class:chat={item.ref.kind === 'chat'}
          onclick={() => {
            onOpen(item);
          }}
        >
          <span class="head">
            <ProjectKey projectKey={item.projectKey} color={item.color} number={item.number} />
            <TaskStatusIcon status={item.status} unread={item.unread} />
          </span>
          <span class="title">{item.title}</span>
        </button>
      {/if}
    </div>
  {/each}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 248px));
    justify-content: center;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-4);
  }

  .slot {
    aspect-ratio: 4 / 5;
    border: 1px dashed var(--color-border);
    border-radius: var(--radius-md);
  }

  .slot.drop {
    border-color: var(--color-accent);
    background: var(--color-accent-soft);
  }

  .tile {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: 100%;
    height: 100%;
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    color: var(--color-ink);
    text-align: left;
    cursor: pointer;
  }

  .tile.chat {
    border-style: dashed;
    box-shadow: none;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .title {
    display: -webkit-box;
    overflow: hidden;
    font-weight: var(--weight-medium);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
</style>
