<script lang="ts">
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import ForkIcon from '../atoms/ForkIcon.svelte';
  import { chipPictures } from '../../lib/core/lightbox.ts';
  import type { Delivery } from '../../lib/core/transcript.ts';
  import { quoteSourceAttr } from '../../lib/actions/quoteSelection.ts';
  import { parseDraft, type QuoteSource } from '../../lib/core/quotes.ts';
  import type { ItemChipView } from '../types.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import AttachmentChip from './AttachmentChip.svelte';
  import QuoteBlock from './QuoteBlock.svelte';

  interface Props {
    text: string;
    attachments: readonly ItemChipView[];
    /** Focuses an attached item's window; chips are inert without it. */
    onOpenItem?: ((chip: ItemChipView) => void) | undefined;
    /** Title of the agent that wrote the message; null when the user did. */
    fromAgent: string | null;
    /** Title of the chat this message picked up from; null for an ordinary message. */
    pickedUpFrom?: string | null;
    /** Opens the chat it picked up from; the marker is plain text without it. */
    onOpenPickedUp?: (() => void) | undefined;
    delivery: Delivery;
    onRetry?: (() => void) | undefined;
    /** Opens a new chat with the conversation before this message; no button without it. */
    onFork?: (() => void) | undefined;
    /** Asks to drop this message and everything after it; no button without it. */
    onRewind?: (() => void) | undefined;
    /** Marked for a moment, e.g. after a link scrolled to it. */
    highlighted?: boolean;
    /** What a quote of this message names; null: not quotable. */
    quoteSource?: QuoteSource | null;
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
    onFork,
    onRewind,
    highlighted = false,
    quoteSource = null,
  }: Props = $props();

  /** Quotes show as blocks with their sources; the text around them as typed. */
  const parts = $derived(parseDraft(text));
  const trimLines = (part: string) => part.replace(/^\n+|\n+$/g, '');

  const pictures = $derived(chipPictures(attachments));
  const hasActions = $derived(onFork !== undefined || onRewind !== undefined);

  /** Without hover, a tap on the message shows its buttons. */
  let revealed = $state(false);

  function toggleActions(event: MouseEvent) {
    if (!hasActions) return;
    if (event.target instanceof Element && event.target.closest('button, a')) return;
    // Selecting text is not a tap.
    if (window.getSelection()?.isCollapsed === false) return;
    revealed = !revealed;
  }
</script>

<!-- The tap only reveals the message's buttons, which are buttons of their own. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="message"
  class:failed={delivery === 'failed'}
  class:revealed
  class:highlighted
  data-highlighted={highlighted ? '' : undefined}
  onclick={toggleActions}
>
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
            {pictures}
            onOpen={onOpenItem &&
              (() => {
                onOpenItem(chip);
              })}
          />
        </li>
      {/each}
    </ul>
  {/if}
  {#if text !== '' || hasActions}
    <div class="row">
      {#if text !== ''}
        <div
          class="bubble"
          class:pending={delivery === 'sending'}
          class:quoted={parts.quotes.length > 0}
          data-quote-source={quoteSource ? quoteSourceAttr(quoteSource) : undefined}
        >
          {#if parts.quotes.length === 0}{text}{:else}
            {#each parts.texts as part, index (index)}
              {@const quote = parts.quotes[index]}
              {#if trimLines(part) !== ''}<p class="part">{trimLines(part)}</p>{/if}
              {#if quote}<QuoteBlock source={quote.source} text={quote.text} />{/if}
            {/each}
          {/if}
        </div>
      {/if}
      {#if hasActions}
        <span class="actions">
          {#if onRewind}
            <IconButton icon={Undo2} label="Rewind to here" size="sm" onclick={onRewind} />
          {/if}
          {#if onFork}
            <IconButton icon={ForkIcon} label="Fork from this message" size="sm" onclick={onFork} />
          {/if}
        </span>
      {/if}
    </div>
  {/if}
  {#if delivery === 'queued'}
    <span class="status">Queued · runs after this turn</span>
  {:else if delivery === 'next_step'}
    <span class="status">Sent · read at the agent's next step</span>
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
    transition: box-shadow var(--duration-medium) var(--ease-out);
  }

  .bubble.quoted {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    --quote-bg: var(--color-surface);
  }

  .part {
    margin: 0;
  }

  .row {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    max-width: 100%;
  }

  /* Beside the bubble while the pointer is over the message; out of the flow. */
  .actions {
    position: absolute;
    display: flex;
    right: 100%;
    bottom: 0;
    padding-right: var(--space-1);
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .actions :global(.icon-button) {
    color: var(--color-ink-muted);
  }

  .message:hover .actions,
  .actions:focus-within {
    opacity: 1;
  }

  /* Without hover, a tap on the message shows it under the bubble, a full touch target. */
  @media (hover: none) {
    .actions {
      position: static;
      display: none;
      padding: 0;
      opacity: 1;
      --touch-min: 48px;
    }

    .revealed .actions {
      display: flex;
    }
  }

  .highlighted .bubble {
    box-shadow: 0 0 0 2px var(--color-accent);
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
