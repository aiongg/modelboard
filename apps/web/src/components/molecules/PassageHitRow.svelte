<script lang="ts">
  import TextQuote from '@lucide/svelte/icons/text-quote';
  import type { TextRun } from '../../lib/core/history.ts';
  import Icon from '../atoms/Icon.svelte';

  /** A passage of an earlier conversation found by search; a tap opens it in the reader. */
  interface Props {
    /** The conversation's title. */
    title: string;
    runs: readonly TextRun[];
    /** Finger-sized, for touch screens. */
    touch?: boolean;
    onSelect: () => void;
  }

  let { title, runs, touch = false, onSelect }: Props = $props();
</script>

<button type="button" class="row" class:touch onclick={onSelect}>
  <span class="kind" title="Passage in an earlier chat" role="img" aria-label="Passage in a chat">
    <Icon icon={TextQuote} size={14} />
  </span>
  <span class="title">{title}</span>
  <!-- prettier-ignore -->
  <span class="snippet">{#each runs as run, index (index)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
</button>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 32px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .row.touch {
    min-height: 48px;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .kind {
    display: inline-flex;
    flex: none;
    color: var(--color-ink-muted);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .snippet {
    flex: 1 0 100%;
    min-width: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-chat);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  mark {
    border-radius: 2px;
    background: var(--color-warning-soft);
    color: inherit;
  }
</style>
