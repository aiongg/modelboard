<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import NavItemRow from '../molecules/NavItemRow.svelte';
  import type { NavItemView } from '../types.ts';

  /** The side nav's Recent view: the shown group's open tasks and chats in one list. */
  interface Props {
    /** Every open item of the group that is not pinned, last activity first. */
    items: readonly NavItemView[];
    /** What shows before "Show all". */
    recent: readonly NavItemView[];
    /** `navKey` of the task or chat on screen. */
    currentId: string | null;
    onSelect: (item: NavItemView) => void;
    dragRow?: ((item: NavItemView) => Attachment<HTMLElement>) | undefined;
    /** The id of an item dragged by the pin drag, shown lifted. */
    lifted?: string | null;
    /** Finger-sized rows. */
    touch?: boolean;
  }

  let {
    items,
    recent,
    currentId,
    onSelect,
    dragRow,
    lifted = null,
    touch = false,
  }: Props = $props();

  let all = $state(false);
  const shown = $derived(all ? items : recent);
</script>

<div class="list">
  {#if shown.length === 0}
    <p class="note">No recent chats</p>
  {/if}
  {#each shown as item (item.id)}
    <div class:lifted={lifted === item.id}>
      <NavItemRow
        {item}
        current={item.id === currentId}
        onSelect={() => {
          onSelect(item);
        }}
        drag={dragRow?.(item)}
        {touch}
      />
    </div>
  {/each}
  {#if recent.length < items.length}
    <button
      type="button"
      class="more"
      class:touch
      onclick={() => {
        all = !all;
      }}
    >
      {all ? 'Show less' : `Show all ${String(items.length)}`}
    </button>
  {/if}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
  }

  .note,
  .more {
    display: flex;
    align-items: center;
    min-height: 32px;
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .more {
    width: 100%;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .more.touch {
    min-height: 48px;
  }

  .more:hover {
    background: var(--color-surface-hover);
  }

  .lifted {
    opacity: 0.35;
  }
</style>
