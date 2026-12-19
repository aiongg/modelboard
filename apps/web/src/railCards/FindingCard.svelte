<script lang="ts">
  import type { FindingItem } from '@modelboard/shared';
  import Markdown from '../components/atoms/Markdown.svelte';
  import { quoteSourceAttr } from '../lib/actions/quoteSelection.ts';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<FindingItem> = $props();

  const source = $derived(
    quoteSourceAttr({ kind: 'resource', id: card.id, title: itemLabel(card).title }),
  );
</script>

<div class="body" data-quote-source={source}>
  <p class="claim">{card.data.claim}</p>
  {#if card.data.confidence}
    <span class="confidence {card.data.confidence}">{card.data.confidence} confidence</span>
  {/if}
  {#if card.data.evidence}<Markdown source={card.data.evidence} />{/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
    font-size: var(--text-chat);
  }

  .claim {
    margin: 0;
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
  }

  .confidence {
    padding: 1px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--color-surface-hover);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .confidence.high {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .confidence.low {
    background: var(--color-warning-soft);
    color: var(--color-warning);
  }
  /* Markdown is a size container: shrink-wrapped by the column's flex-start, it would get no width. */
  .body :global(.markdown) {
    align-self: stretch;
  }
</style>
