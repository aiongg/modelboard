<script lang="ts" generics="T extends { readonly id: string }">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    /** Follows the label, e.g. the workspace the chats belong to. */
    detail?: string | undefined;
    items: readonly T[];
    /** Rows shown until "Show all"; every row shows when null. */
    limit: number | null;
    row: Snippet<[T]>;
    /** Shown instead of the rows when there are none. */
    empty?: Snippet;
    /** After the rows, e.g. an action or a progress note. */
    footer?: Snippet;
  }

  let { label, detail, items, limit, row, empty, footer }: Props = $props();

  let expanded = $state(false);
  const collapsible = $derived(limit !== null && items.length > limit);
  const shown = $derived(
    expanded || !collapsible || limit === null ? items : items.slice(0, limit),
  );
</script>

<section class="section" aria-label={detail ? `${label}, ${detail}` : label}>
  <h2 class="heading">
    <span class="label">{label}</span>
    {#if detail}<span class="detail">· {detail}</span>{/if}
  </h2>
  <div class="rows">
    {#each shown as item (item.id)}
      {@render row(item)}
    {:else}
      {@render empty?.()}
    {/each}
  </div>
  {#if collapsible}
    <button
      type="button"
      class="more"
      onclick={() => {
        expanded = !expanded;
      }}
    >
      {expanded ? 'Show fewer' : `Show all (${String(items.length)})`}
    </button>
  {/if}
  {@render footer?.()}
</section>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .heading {
    display: flex;
    gap: var(--space-1);
    min-width: 0;
    margin: 0;
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .label {
    flex: none;
  }

  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    text-transform: none;
    letter-spacing: normal;
    white-space: nowrap;
  }

  .rows {
    display: flex;
    flex-direction: column;
  }

  .more {
    align-self: flex-start;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-accent);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .more:hover {
    background: var(--color-surface-hover);
  }
</style>
