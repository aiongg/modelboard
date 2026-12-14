<script lang="ts">
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import type { LinkItem } from '@modelboard/shared';
  import Icon from '../components/atoms/Icon.svelte';
  import Markdown from '../components/atoms/Markdown.svelte';
  import type { RailCardProps } from './types.ts';

  let { card }: RailCardProps<LinkItem> = $props();
</script>

<div class="body">
  <a class="link" href={card.data.url} target="_blank" rel="noopener noreferrer">
    <span class="title">{card.data.title}</span>
    <Icon icon={ExternalLink} size={14} />
  </a>
  <span class="url">{card.data.url}</span>
  {#if card.data.note}<Markdown source={card.data.note} />{/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-4);
    overflow-y: auto;
    font-size: var(--text-chat);
  }

  .link {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-accent);
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
  }

  .url {
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }
</style>
