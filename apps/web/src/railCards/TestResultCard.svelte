<script lang="ts">
  import type { TestResultItem } from '@modelboard/shared';
  import Markdown from '../components/atoms/Markdown.svelte';
  import { quoteSourceAttr } from '../lib/actions/quoteSelection.ts';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<TestResultItem> = $props();

  const source = $derived(
    quoteSourceAttr({ kind: 'resource', id: card.id, title: itemLabel(card).title }),
  );

  const counts = $derived(
    [
      `${String(card.data.passed)} passed`,
      `${String(card.data.failed)} failed`,
      ...(card.data.skipped > 0 ? [`${String(card.data.skipped)} skipped`] : []),
    ].join(' · '),
  );
</script>

<div class="body" data-quote-source={source}>
  <code class="command">{card.data.command}</code>
  <p class="outcome">
    <span class="badge {card.data.outcome}">{card.data.outcome}</span>
    <span class="counts">{counts}</span>
  </p>
  {#if card.data.summary}<Markdown source={card.data.summary} />{/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
    font-size: var(--text-chat);
  }

  .command {
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .outcome {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
  }

  .badge {
    padding: 1px var(--space-2);
    border-radius: var(--radius-pill);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .badge.passed {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  .badge.failed,
  .badge.error {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }

  .counts {
    color: var(--color-ink-muted);
  }
</style>
