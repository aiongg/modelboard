<script lang="ts">
  import type { ImageItem } from '@modelboard/shared';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<ImageItem> = $props();
</script>

<figure class="body">
  <a href={ctx.files.rawUrl(card.data.path)} target="_blank" rel="noopener noreferrer">
    <img src={ctx.files.rawUrl(card.data.path)} alt={card.data.caption || card.data.path} />
  </a>
  <figcaption>
    {#if card.data.caption}<span>{card.data.caption}</span>{/if}
    <code>{card.data.path}</code>
  </figcaption>
</figure>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
  }

  img {
    display: block;
    max-width: 100%;
    height: auto;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-canvas);
  }

  figcaption {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--text-sm);
  }

  code {
    color: var(--color-ink-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
