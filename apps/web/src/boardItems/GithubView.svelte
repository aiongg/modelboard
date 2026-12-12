<script lang="ts">
  import type { GithubItem } from '@modelboard/shared';
  import GithubCard from './GithubCard.svelte';
  import GithubWindow from '../components/organisms/GithubWindow.svelte';
  import type { ItemViewProps } from './types.ts';

  let { item, controls, ctx }: ItemViewProps<GithubItem> = $props();

  const view = $derived(ctx.github(item.data.repo, item.data.items));

  function refresh() {
    ctx.onGithubRefresh(item.data.repo, item.data.items);
  }
</script>

{#if ctx.compact}
  <GithubCard {item} {controls} {ctx} />
{:else}
  <GithubWindow
    repo={item.data.repo}
    items={item.data.items}
    title={item.data.title}
    note={item.data.note}
    itemNotes={item.data.itemNotes}
    {view}
    {controls}
    onRefresh={refresh}
    detail={(number: number) => ctx.githubDetail(item.data.repo, number)}
    onDetailLoad={(number: number, updatedAt: string | null) => {
      ctx.onGithubDetailLoad(item.data.repo, number, updatedAt);
    }}
    diff={ctx.githubDiff(item.data.repo)}
    summaries={ctx.githubSummaries(item.data.repo)}
    onItemsChange={(items: number[]) => {
      ctx.onGithubItems(item.id, items);
    }}
    onTitleChange={(title: string) => {
      ctx.onGithubTitle(item.id, title);
    }}
    onClose={() => {
      ctx.onDelete(item.id);
    }}
  />
{/if}
