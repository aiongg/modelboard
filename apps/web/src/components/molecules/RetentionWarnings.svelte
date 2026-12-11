<script lang="ts">
  import type { RetentionWarning } from '../../lib/core/retention.ts';

  interface Props {
    /** Config directories where Claude Code deletes chat history early. */
    warnings: readonly RetentionWarning[];
  }

  let { warnings }: Props = $props();
</script>

{#if warnings.length > 0}
  <div class="warnings">
    <h3 class="subtitle">Chat history</h3>
    {#each warnings as warning (`${warning.machine ?? ''}/${warning.account ?? ''}`)}
      <p class="warning" role="status">
        {warning.label}:
        {#if warning.persisted}
          Claude Code deletes chats older than {String(warning.days)}
          {warning.days === 1 ? 'day' : 'days'}.
        {:else}
          Claude Code does not keep chats.
        {/if}
        Set <code>cleanupPeriodDays</code> in {warning.account === null
          ? 'the default'
          : 'that account’s'} settings.json to keep them longer.
      </p>
    {/each}
  </div>
{/if}

<style>
  .warnings {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .subtitle {
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .warning {
    margin: 0;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-warning-soft);
    font-size: var(--text-xs);
  }
</style>
