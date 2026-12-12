<script lang="ts">
  import type { GithubItem } from '@modelboard/shared';
  import GithubPreview from '../components/organisms/GithubPreview.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<GithubItem> = $props();

  const view = $derived(ctx.github(item.data.repo, item.data.items));
</script>

<GithubPreview
  repo={item.data.repo}
  items={item.data.items}
  title={item.data.title}
  {view}
  {controls}
  onRefresh={() => {
    ctx.onGithubRefresh(item.data.repo, item.data.items);
  }}
  onOpen={() => {
    ctx.onOpenItem(item.id);
  }}
/>
