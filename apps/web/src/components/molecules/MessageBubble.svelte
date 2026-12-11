<script lang="ts">
  import type { Delivery } from '../../lib/core/transcript.ts';
  import type { AttachmentChipView } from '../types.ts';
  import AttachmentChip from './AttachmentChip.svelte';

  interface Props {
    text: string;
    attachments: readonly AttachmentChipView[];
    /** Focuses an attached item's window; chips are inert without it. */
    onOpenItem?: ((chip: AttachmentChipView) => void) | undefined;
    /** Title of the agent that wrote the message; null when the user did. */
    fromAgent: string | null;
    /** Title of the chat this message picked up from; null for an ordinary message. */
    pickedUpFrom?: string | null;
    /** Opens the chat it picked up from; the marker is plain text without it. */
    onOpenPickedUp?: (() => void) | undefined;
    delivery: Delivery;
    onRetry?: (() => void) | undefined;
  }

  let {
    text,
    attachments,
    onOpenItem,
    fromAgent,
    pickedUpFrom = null,
    onOpenPickedUp,
    delivery,
    onRetry,
  }: Props = $props();
</script>

<div class="message" class:failed={delivery === 'failed'}>
  {#if fromAgent !== null}<span class="from">from {fromAgent}</span>{/if}
  {#if pickedUpFrom !== null}
    <span class="from">
      Picked up from
      {#if onOpenPickedUp}
        <button type="button" class="link" onclick={onOpenPickedUp}>{pickedUpFrom}</button>
      {:else}
        {pickedUpFrom}
      {/if}
    </span>
  {/if}
  {#if attachments.length > 0}
    <ul class="attachments" aria-label="Attached items">
      {#each attachments as chip (chip.itemId)}
        <li>
          <AttachmentChip
            {chip}
            onOpen={onOpenItem &&
              (() => {
                onOpenItem(chip);
              })}
          />
        </li>
      {/each}
    </ul>
  {/if}
  {#if text !== ''}
    <div class="bubble" class:pending={delivery === 'sending'}>{text}</div>
  {/if}
  {#if delivery === 'queued'}
    <span class="status">Queued · runs after this turn</span>
  {:else if delivery === 'sending'}
    <span class="status">Sending…</span>
  {:else if delivery === 'failed'}
    <span class="status error">
      Not sent
      {#if onRetry}
        · <button type="button" class="retry" onclick={onRetry}>Retry</button>
      {/if}
    </span>
  {/if}
</div>

<style>
  .message {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    margin-left: 12%;
  }

  .from {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .attachments {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-1);
    max-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .attachments li {
    min-width: 0;
    max-width: 100%;
  }

  .bubble {
    max-width: 100%;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-lg) var(--radius-lg) var(--radius-sm) var(--radius-lg);
    background: var(--color-bubble);
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .bubble.pending {
    opacity: 0.7;
  }

  .failed .bubble {
    box-shadow: inset 0 0 0 1px var(--color-danger);
  }

  .status {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .status.error {
    color: var(--color-danger);
  }

  .retry,
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-size: inherit;
    font-weight: var(--weight-medium);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
