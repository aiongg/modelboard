<script lang="ts">
  import { formatQuotaPercent, quotaView } from '../../lib/core/quota.ts';
  import type { PlanUsage } from '../types.ts';

  interface Props {
    usage: PlanUsage;
    now: number;
    /** One line per limit without the burn rate, for lists of accounts. */
    compact?: boolean;
  }

  let { usage, now, compact = false }: Props = $props();

  const view = $derived(quotaView(usage.reading, now));
  const windows = $derived([view.fiveHour, view.weekly]);
</script>

<span class="quota" class:compact>
  {#each windows as w (w.name)}
    <span class="window" class:warn={w.warn}>
      <span class="name">{compact && w.name === 'Weekly' ? 'Wk' : w.name}</span>
      <span class="meter" aria-hidden="true">
        <span style:width="{Math.min(100, Math.max(0, w.percent))}%"></span>
      </span>
      <span class="percent">{formatQuotaPercent(w.percent)}</span>
      <span class="reset">{w.reset}</span>
      {#if !compact && w.burn}<span class="line">{w.burn}</span>{/if}
      {#if w.runOut}<span class="line run-out">{w.runOut}</span>{/if}
    </span>
  {/each}
  {#if !compact || view.stale}
    <span class="age" class:stale={view.stale}>
      Plan usage {view.age}{usage.from ? ` on ${usage.from}` : ''}
    </span>
  {/if}
</span>

<style>
  .quota {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }

  .quota.compact {
    gap: 2px;
    font-size: var(--text-xs);
  }

  .window {
    display: grid;
    grid-template-columns: 3.5em 1fr auto;
    align-items: center;
    column-gap: var(--space-2);
    row-gap: 2px;
  }

  .compact .window {
    grid-template-columns: 1.6em 3em auto 1fr;
  }

  .name {
    color: var(--color-ink-muted);
  }

  .percent {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .meter {
    height: 4px;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
  }

  .meter span {
    display: block;
    height: 100%;
    background: var(--color-accent);
  }

  .warn .meter span {
    background: var(--color-warning);
  }

  .warn .percent,
  .run-out {
    color: var(--color-warning);
  }

  .reset,
  .line {
    grid-column: 1 / -1;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .compact .reset {
    overflow: hidden;
    grid-column: auto;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .run-out {
    font-size: var(--text-xs);
  }

  .age {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .age.stale {
    color: var(--color-warning);
  }
</style>
