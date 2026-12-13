<script lang="ts">
  import { railCardView } from './registry.ts';
  import type { RailCardProps } from './types.ts';

  /** A card opened in the context rail, by its kind's view. */
  let { card, ctx }: RailCardProps = $props();

  const View = $derived(railCardView(card));
</script>

{#if View}
  <View {card} {ctx} />
{:else}
  <p class="notice">This kind of card can't be shown here.</p>
{/if}

<style>
  .notice {
    margin: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
