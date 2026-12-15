<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import { formatHistoryDate } from '../../lib/core/history.ts';
  import type { Delivery } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import Markdown from '../atoms/Markdown.svelte';

  /** A message from another agent, folded to one line on the agent's side. */
  interface Props {
    text: string;
    /** The sender's name: a task's key and title, an agent's title. */
    from: string;
    /** ISO time it arrived. */
    at: string;
    delivery: Delivery;
    linkFile?: ((text: string) => FileRef | null) | undefined;
    onOpenFile?: ((ref: FileRef) => void) | undefined;
  }

  let { text, from, at, delivery, linkFile, onOpenFile }: Props = $props();

  let expanded = $state(false);

  /** The time today, else the date. */
  const time = $derived.by(() => {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
      : formatHistoryDate(at);
  });
  const waiting = $derived(
    delivery === 'queued' ? 'queued' : delivery === 'next_step' ? 'next step' : null,
  );
</script>

<div class="received">
  <button
    type="button"
    class="toggle"
    aria-expanded={expanded}
    onclick={() => {
      expanded = !expanded;
    }}
  >
    <span class="chevron" class:open={expanded}><Icon icon={ChevronRight} size={14} /></span>
    <span class="label">Received message</span>
    <span class="from" title={from}>{from}</span>
    {#if waiting}<span class="meta">{waiting}</span>{/if}
    {#if time !== ''}<span class="meta">{time}</span>{/if}
  </button>
  {#if expanded}
    <div class="body">
      <Markdown source={text} {linkFile} {onOpenFile} />
    </div>
  {/if}
</div>

<style>
  .received {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-width: 0;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 100%;
    min-height: 26px;
    padding: 0 var(--space-2) 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .toggle:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .chevron {
    display: inline-flex;
    flex: none;
    transition: rotate var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    rotate: 90deg;
  }

  .label,
  .meta {
    flex: none;
    white-space: nowrap;
  }

  .from {
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .body {
    align-self: stretch;
    margin: 2px 0 0 10px;
    padding: 0 0 0 var(--space-2);
    border-left: 1px solid var(--color-border);
  }
</style>
