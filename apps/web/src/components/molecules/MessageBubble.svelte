<script lang="ts">
  import type { Delivery } from '../../lib/core/transcript.ts';

  interface Props {
    text: string;
    /** Title of the agent that wrote the message; null when the user did. */
    fromAgent: string | null;
    delivery: Delivery;
    onRetry?: (() => void) | undefined;
  }

  let { text, fromAgent, delivery, onRetry }: Props = $props();
</script>

<div class="message" class:failed={delivery === 'failed'}>
  {#if fromAgent !== null}<span class="from">from {fromAgent}</span>{/if}
  <div class="bubble" class:pending={delivery === 'sending'}>{text}</div>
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

  .retry {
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
