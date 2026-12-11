<script lang="ts">
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import NotebookPen from '@lucide/svelte/icons/notebook-pen';
  import Snowflake from '@lucide/svelte/icons/snowflake';
  import X from '@lucide/svelte/icons/x';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import type { PickupOffer } from '../../lib/core/pickup.ts';

  type PickupOfferReason = PickupOffer['reason'];

  interface Props {
    reason: PickupOfferReason;
    /** Why the chat offers a new one, e.g. how long it has been idle and how large it is. */
    detail: string;
    onPickUp: () => void;
    /**
     * Given when the offer interrupts a send: the composer keeps the message, and the user picks
     * a new chat, sends it here anyway, or dismisses the question.
     */
    onSendAnyway?: (() => void) | undefined;
    onDismiss?: (() => void) | undefined;
  }

  let { reason, detail, onPickUp, onSendAnyway, onDismiss }: Props = $props();

  const asking = $derived(onSendAnyway !== undefined);
</script>

<div class="offer" class:asking role={asking ? 'alert' : undefined}>
  <p class="detail">
    <span class="icon">
      <Icon icon={reason === 'handoff' ? NotebookPen : Snowflake} size={14} />
    </span>
    <span class="text">{detail}</span>
    {#if onDismiss}
      <IconButton icon={X} label="Dismiss" size="sm" onclick={onDismiss} />
    {/if}
  </p>
  <div class="actions">
    {#if onSendAnyway}
      <Button variant="outline" onclick={onSendAnyway}>Send anyway</Button>
    {/if}
    <Button variant={asking ? 'primary' : 'outline'} onclick={onPickUp}>
      <Icon icon={MessageSquarePlus} size={14} />
      Pick up in a new chat
    </Button>
  </div>
</div>

<style>
  .offer {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .offer.asking {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-accent-soft);
    color: var(--color-ink);
  }

  .detail {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    margin: 0;
    line-height: 1.4;
  }

  .icon {
    display: inline-flex;
    flex: none;
    padding-top: 1px;
    color: var(--color-accent);
  }

  .text {
    flex: 1;
    min-width: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .asking .actions {
    justify-content: flex-end;
  }
</style>
