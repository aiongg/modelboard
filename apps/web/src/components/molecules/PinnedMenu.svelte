<script lang="ts">
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { NavItemView } from '../types.ts';
  import NavItemRow from './NavItemRow.svelte';

  /** The task header's "Pinned" button: the board's pinned tasks and chats, in board order. */
  interface Props {
    items: readonly NavItemView[];
    /** `NavItemView.id` of the task or chat on screen. */
    currentId: string | null;
    onSelect: (item: NavItemView) => void;
    /** Opens the Board page; absent where there is none (phones). */
    onBoard?: (() => void) | undefined;
    /** Finger-sized rows. */
    touch?: boolean;
  }

  let { items, currentId, onSelect, onBoard, touch = false }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  function choose(action: () => void): void {
    open = false;
    action();
  }
</script>

<span class="menu-anchor" bind:this={anchor}>
  <IconButton
    icon={LayoutGrid}
    label="Pinned"
    size="sm"
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => {
      open = !open;
    }}
  />
  <Popover
    {open}
    {anchor}
    align="end"
    width="340px"
    label="Pinned"
    onClose={() => {
      open = false;
    }}
  >
    <div class="menu">
      {#each items as item (item.id)}
        <NavItemRow
          {item}
          inPins
          current={item.id === currentId}
          {touch}
          onSelect={() => {
            choose(() => {
              onSelect(item);
            });
          }}
        />
      {/each}
      {#if onBoard}
        <button
          type="button"
          class="board"
          class:touch
          onclick={() => {
            choose(onBoard);
          }}
        >
          <Icon icon={LayoutGrid} size={16} /> Open board
        </button>
      {/if}
    </div>
  </Popover>
</span>

<style>
  .menu-anchor {
    position: relative;
    display: inline-flex;
  }

  .menu {
    display: flex;
    flex-direction: column;
    padding: var(--space-1);
    overflow-y: auto;
  }

  .board {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    margin-top: var(--space-1);
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-top: 1px solid var(--color-border);
    border-radius: 0 0 var(--radius-sm) var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .board.touch {
    min-height: 48px;
  }

  .board:hover {
    background: var(--color-surface-hover);
  }
</style>
