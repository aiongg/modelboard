<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { OwnerQuote } from '@modelboard/shared';
  import type { FileRef } from '../../lib/core/fileRefs.ts';
  import { entryTime } from '../../lib/core/history.ts';
  import type { Delivery } from '../../lib/core/transcript.ts';
  import Icon from '../atoms/Icon.svelte';
  import Markdown from '../atoms/Markdown.svelte';

  /**
   * A message from another agent, folded to one line on the agent's side. One relaying a message
   * the owner typed shows the owner's words, with the agent's note folded.
   */
  interface Props {
    text: string;
    ownerQuote?: OwnerQuote | null | undefined;
    /** The sender's name: a task's key and title, an agent's title. */
    from: string;
    /** ISO time it arrived. */
    at: string;
    delivery: Delivery;
    linkFile?: ((text: string) => FileRef | null) | undefined;
    onOpenFile?: ((ref: FileRef) => void) | undefined;
  }

  let { text, ownerQuote = null, from, at, delivery, linkFile, onOpenFile }: Props = $props();

  let expanded = $state(false);

  const time = $derived(entryTime(at));
  const quotedFrom = $derived(
    ownerQuote === null ? '' : (ownerQuote.task?.key ?? `“${ownerQuote.chatTitle}”`),
  );
  const foldable = $derived(ownerQuote === null || text !== '');
  const waiting = $derived(
    delivery === 'queued' ? 'queued' : delivery === 'next_step' ? 'next step' : null,
  );
</script>

<div class="received">
  <button
    type="button"
    class="toggle"
    disabled={!foldable}
    aria-expanded={expanded}
    onclick={() => {
      expanded = !expanded;
    }}
  >
    <span class="chevron" class:open={expanded} class:hidden={!foldable}>
      <Icon icon={ChevronRight} size={14} />
    </span>
    {#if ownerQuote}
      <span class="label">Owner’s message</span>
      <span class="from" title="relayed by {from} from {quotedFrom}">
        relayed by {from} from {quotedFrom}
      </span>
    {:else}
      <span class="label">Received message</span>
      <span class="from" title={from}>{from}</span>
    {/if}
    {#if waiting}<span class="meta">{waiting}</span>{/if}
    {#if time !== ''}<span class="meta">{time}</span>{/if}
  </button>
  {#if ownerQuote}
    <blockquote class="quote">{ownerQuote.text}{ownerQuote.cut ? ' […]' : ''}</blockquote>
  {/if}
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

  .toggle:disabled {
    cursor: default;
  }

  .toggle:disabled:hover {
    background: transparent;
    color: var(--color-ink-muted);
  }

  .chevron.hidden {
    visibility: hidden;
  }

  .quote {
    align-self: stretch;
    margin: 2px 0 0 10px;
    padding: 0 0 0 var(--space-2);
    border-left: 2px solid var(--color-border);
    color: var(--color-ink);
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .body {
    align-self: stretch;
    margin: 2px 0 0 10px;
    padding: 0 0 0 var(--space-2);
    border-left: 1px solid var(--color-border);
  }
</style>
