<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ShieldQuestion from '@lucide/svelte/icons/shield-question';
  import X from '@lucide/svelte/icons/x';
  import { toolInputSummary } from '../../lib/core/toolSummary.ts';
  import { toolLabel } from '../../lib/core/toolLabel.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';

  interface Props {
    toolName: string;
    input: unknown;
    title: string | null;
    reason: string | null;
    decision: 'pending' | 'allowed' | 'denied';
    onDecide: (decision: 'allow' | 'deny') => void;
  }

  let { toolName, input, title, reason, decision, onDecide }: Props = $props();

  const summary = $derived(toolInputSummary(toolName, input));
</script>

<div
  class="card"
  class:pending={decision === 'pending'}
  role="group"
  aria-label="Permission request"
>
  <div class="head">
    <span class="icon"><Icon icon={ShieldQuestion} size={16} /></span>
    <span class="title" title={toolName}>{title ?? `Allow ${toolLabel(toolName)}?`}</span>
  </div>
  {#if summary}<code class="summary">{summary}</code>{/if}
  {#if reason}<p class="reason">{reason}</p>{/if}
  {#if decision === 'pending'}
    <div class="actions">
      <Button
        variant="outline"
        onclick={() => {
          onDecide('deny');
        }}
      >
        Deny
      </Button>
      <Button
        variant="primary"
        onclick={() => {
          onDecide('allow');
        }}
      >
        Allow
      </Button>
    </div>
  {:else}
    <p class="decision" class:denied={decision === 'denied'}>
      <Icon icon={decision === 'allowed' ? Check : X} size={14} />
      {decision === 'allowed' ? 'Allowed' : 'Denied'}
    </p>
  {/if}
</div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .card.pending {
    border-color: color-mix(in srgb, var(--color-warning) 55%, transparent);
    background: var(--color-warning-soft);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .icon {
    display: inline-flex;
    color: var(--color-warning);
  }

  .title {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .summary {
    display: block;
    overflow: hidden;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reason {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .decision {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .decision.denied {
    color: var(--color-danger);
  }
</style>
