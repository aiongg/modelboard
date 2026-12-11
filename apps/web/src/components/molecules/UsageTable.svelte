<script lang="ts">
  import type { UsageSectionView } from '../types.ts';

  interface Props {
    section: UsageSectionView;
  }

  let { section }: Props = $props();
</script>

<section class="card" aria-labelledby="usage-{section.key}">
  <h2 class="title" id="usage-{section.key}">
    {section.title}{#if section.summary}<span class="summary">{section.summary}</span>{/if}
  </h2>
  {#if section.rows.length === 0}
    <p class="empty">Nothing in this range.</p>
  {:else}
    <div class="row head" aria-hidden="true">
      <span class="name">{section.column}</span>
      <span class="num">tokens</span>
      <span class="num">API-equiv.</span>
    </div>
    <ul class="rows">
      {#each section.rows as row (row.key)}
        <li>
          {#if row.onOpen}
            <button type="button" class="row link" onclick={row.onOpen}>
              {@render body(row)}
            </button>
          {:else}
            <div class="row">{@render body(row)}</div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#snippet body(row: UsageSectionView['rows'][number])}
  <span class="name">
    <span class="label">{row.name}</span>
    {#if row.detail}<small class="detail">{row.detail}</small>{/if}
  </span>
  <span class="num">{row.tokens}</span>
  <span class="num cost">{row.cost}</span>
  <span class="meter" aria-hidden="true">
    <i style:width="{(row.share * 100).toFixed(1)}%"></i>
  </span>
{/snippet}

<style>
  .card {
    display: grid;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .title {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .summary {
    font-variant-numeric: tabular-nums;
    letter-spacing: 0;
    text-transform: none;
  }

  .empty {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .rows {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 5.5em;
    column-gap: var(--space-3);
    row-gap: 4px;
    align-items: baseline;
    width: 100%;
    padding: var(--space-2) 0;
    font-size: var(--text-sm);
    text-align: left;
  }

  .head {
    padding: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .link {
    min-height: 44px;
    margin: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .link:hover .label {
    text-decoration: underline;
  }

  .name {
    display: grid;
    min-width: 0;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .link .label {
    color: var(--color-accent);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .detail {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .num {
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .cost {
    font-weight: var(--weight-medium);
  }

  .meter {
    grid-column: 1 / -1;
    height: 3px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--color-border);
  }

  .meter i {
    display: block;
    height: 100%;
    background: var(--color-accent);
  }
</style>
