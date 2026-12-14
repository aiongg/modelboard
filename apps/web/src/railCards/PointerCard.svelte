<script lang="ts">
  import type { PointerItem } from '@modelboard/shared';
  import Markdown from '../components/atoms/Markdown.svelte';
  import RailFile from '../components/organisms/RailFile.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<PointerItem> = $props();
  const target = $derived(card.data.target);
</script>

{#if target.kind === 'file'}
  <RailFile
    files={ctx.files}
    actions={ctx.fileActions}
    rootName={ctx.rootName}
    path={target.path}
    range={target.range}
    note={card.data.note}
  />
{:else}
  <div class="body">
    {#if card.data.note}<Markdown source={card.data.note} />{/if}
    <button
      type="button"
      class="open"
      onclick={() => {
        ctx.onOpen({ kind: 'card', cardId: target.cardId });
      }}
    >
      Show the card
    </button>
  </div>
{/if}

<style>
  .body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    font-size: var(--text-chat);
  }

  .open {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    cursor: pointer;
  }
  /* Markdown is a size container: shrink-wrapped by the column's flex-start, it would get no width. */
  .body :global(.markdown) {
    align-self: stretch;
  }
</style>
