<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import type { ItemId, MockupItem } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import { escape } from '../lib/actions/escape.ts';
  import MockupCard from './MockupCard.svelte';

  /**
   * A mockup card large, under the task header over the chat and the rail: a page built for a
   * desktop window gets the room it was made for, and a phone page shows at its own width.
   */
  interface Props {
    /** Null: the card is not loaded yet, or not there. */
    card: MockupItem | null;
    loading: boolean;
    /** The card's earlier versions, newest first. */
    earlier: readonly ItemId[];
    onVersion: (id: ItemId) => void;
    onClose: () => void;
    /** Small screens: 48px tap targets. */
    compact?: boolean;
  }

  let { card, loading, earlier, onVersion, onClose, compact = false }: Props = $props();
</script>

<div
  class="full"
  {@attach escape(() => {
    onClose();
    return true;
  }, true)}
>
  <div class="bar" class:compact>
    <span class="title">{card?.data.title ?? 'Mockup'}</span>
    {#if earlier.length > 0}
      <span class="versions">
        <span class="current">v{earlier.length + 1}</span>
        {#each earlier as id, index (id)}
          <button
            type="button"
            onclick={() => {
              onVersion(id);
            }}
          >
            v{earlier.length - index}
          </button>
        {/each}
      </span>
    {/if}
    <IconButton icon={X} label="Close mockup" size={compact ? 'md' : 'sm'} onclick={onClose} />
  </div>
  {#if card}
    {#key card.id}
      <MockupCard {card} />
    {/key}
  {:else}
    <p class="notice">{loading ? 'Loading…' : 'This mockup is not part of this task.'}</p>
  {/if}
</div>

<style>
  .full {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-size-sm);
    padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4);
    border-bottom: 1px solid var(--color-border);
    font-size: var(--text-sm);
  }

  .bar.compact {
    min-height: 48px;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .versions {
    display: flex;
    flex: none;
    gap: var(--space-2);
    color: var(--color-ink-muted);
  }

  .versions .current {
    color: var(--color-ink);
  }

  .versions button {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    cursor: pointer;
  }

  .notice {
    margin: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
