<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    /** How many idle pins it holds. */
    count: number;
    open: boolean;
    onToggle: (open: boolean) => void;
    onUnpinAll: () => void;
    /** Finger-sized, for touch screens. */
    touch?: boolean;
    /** The idle pins' rows, shown dimmed while open. */
    children: Snippet;
  }

  let { count, open, onToggle, onUnpinAll, touch = false, children }: Props = $props();
</script>

<div class="head" class:touch>
  <button
    type="button"
    class="main"
    aria-expanded={open}
    onclick={() => {
      onToggle(!open);
    }}
  >
    <span class="chev" class:open><Icon icon={ChevronRight} size={14} /></span>
    <span class="title">Idle pins ({count})</span>
  </button>
  {#if open}
    <button type="button" class="unpin" onclick={onUnpinAll}>Unpin all</button>
  {/if}
</div>
{#if open}
  <div class="rows">{@render children()}</div>
{/if}

<style>
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 32px;
    padding: 0 var(--space-1) 0 var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
  }

  .head.touch {
    min-height: 48px;
  }

  .head:hover {
    background: var(--color-surface-hover);
  }

  .main {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    min-height: inherit;
    padding: var(--space-1) 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .chev {
    display: inline-flex;
    flex: none;
    transition: rotate 120ms var(--ease-out);
  }

  .chev.open {
    rotate: 90deg;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .unpin {
    flex: none;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-accent);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .unpin:hover {
    background: var(--color-surface-hover);
  }

  .rows {
    opacity: 0.55;
  }
</style>
