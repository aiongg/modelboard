<script lang="ts">
  import type { GithubItem } from '@modelboard/shared';
  import GithubWindow from '../components/organisms/GithubWindow.svelte';
  import type { RailCardProps } from './types.ts';

  let { card, ctx }: RailCardProps<GithubItem> = $props();
  const repo = $derived(card.data.repo);
</script>

<div class="body">
  <GithubWindow
    {repo}
    items={card.data.items}
    title={card.data.title}
    note={card.data.note}
    itemNotes={card.data.itemNotes}
    view={ctx.github(repo, card.data.items)}
    controls={null}
    onRefresh={() => {
      ctx.onGithubRefresh(repo, card.data.items);
    }}
    detail={(number: number) => ctx.githubDetail(repo, number)}
    onDetailLoad={(number: number, updatedAt: string | null) => {
      ctx.onGithubDetailLoad(repo, number, updatedAt);
    }}
    diff={ctx.githubDiff(repo)}
    summaries={ctx.githubSummaries(repo)}
    onItemsChange={() => undefined}
  />
</div>

<style>
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
