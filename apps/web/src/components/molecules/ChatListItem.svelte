<script lang="ts">
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    title: string;
    /** Time since the chat's last activity, e.g. "3 h ago". */
    elapsed: string;
    /** Message text that matched the search. */
    snippet: string | null;
    onSelect: () => void;
  }

  let { title, elapsed, snippet, onSelect }: Props = $props();
</script>

<button type="button" class="row" onclick={onSelect}>
  <span class="icon"><Icon icon={MessageSquare} size={16} /></span>
  <span class="text">
    <span class="head">
      <span class="title">{title}</span>
      <span class="elapsed">{elapsed}</span>
    </span>
    {#if snippet}<span class="snippet">{snippet}</span>{/if}
  </span>
</button>

<style>
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    width: 100%;
    min-height: 44px;
    padding: var(--space-2) var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--color-surface-hover);
  }

  .icon {
    display: inline-grid;
    padding-top: 2px;
    color: var(--color-ink-muted);
  }

  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }

  .head {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .elapsed {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .snippet {
    display: -webkit-box;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-clamp: 2;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
</style>
