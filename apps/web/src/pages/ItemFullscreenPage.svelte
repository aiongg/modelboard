<script lang="ts">
  import type { Snippet } from 'svelte';
  import { routePath } from '../lib/routing/routes.ts';
  import AgentPage from './AgentPage.svelte';
  import DiffPage from './DiffPage.svelte';
  import FilePage from './FilePage.svelte';
  import GithubPage from './GithubPage.svelte';
  import type { ItemRoute } from './itemRoutes.ts';
  import NotePage from './NotePage.svelte';

  interface Props {
    /** The board item shown full screen on a small screen. */
    route: ItemRoute;
    /** Under a chat: the tab bar, on the Chat tab. */
    chatFooter?: Snippet | undefined;
  }

  let { route, chatFooter }: Props = $props();
</script>

{#key routePath(route)}
  {#if route.kind === 'agent'}
    <AgentPage projectId={route.projectId} agentId={route.agentId} footer={chatFooter} />
  {:else if route.kind === 'github'}
    <GithubPage projectId={route.projectId} itemId={route.itemId} />
  {:else if route.kind === 'note'}
    <NotePage projectId={route.projectId} itemId={route.itemId} />
  {:else if route.kind === 'diff'}
    <DiffPage projectId={route.projectId} itemId={route.itemId} />
  {:else}
    <FilePage projectId={route.projectId} itemId={route.itemId} />
  {/if}
{/key}
