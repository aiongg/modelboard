<script lang="ts">
  import type { GithubItem } from '@modelboard/shared';
  import GithubPreview from '../components/organisms/GithubPreview.svelte';
  import GithubWindow from '../components/organisms/GithubWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<GithubItem> = $props();

  const view = $derived(ctx.github(item.data.repo, item.data.items));

  function refresh() {
    ctx.onGithubRefresh(item.data.repo, item.data.items);
  }
</script>

{#if ctx.compact}
  <GithubPreview
    repo={item.data.repo}
    items={item.data.items}
    {view}
    {controls}
    onRefresh={refresh}
    onOpen={() => {
      ctx.onOpenItem(item.id);
    }}
  />
{:else}
  <GithubWindow
    repo={item.data.repo}
    items={item.data.items}
    {view}
    {controls}
    onRefresh={refresh}
    onItemsChange={(items: number[]) => {
      ctx.onGithubItems(item.id, items);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
