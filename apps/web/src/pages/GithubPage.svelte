<script lang="ts">
  import type { ItemId, WorkspaceId } from '@modelboard/shared';
  import GithubWindow from '../components/organisms/GithubWindow.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { workspacePath } from '../lib/routing/routes.ts';
  import { getBoardStores, getGithubStore, getRouter } from '../lib/state/context.ts';
  import { backToBoard } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    itemId: ItemId;
  }

  let { workspaceId, itemId }: Props = $props();

  const boards = getBoardStores();
  const github = getGithubStore();
  const router = getRouter();

  const board = $derived(boards.get(workspaceId));
  const tracked = $derived.by(() => {
    const item = board.items.get(itemId);
    return item?.kind === 'github' ? item : null;
  });

  // Set while this page deletes its window and leaves, so the redirect below stays out of the way.
  let deleting = false;

  function remove() {
    deleting = true;
    backToBoard(router, workspaceId);
    board.deleteItem(itemId);
  }

  // A link to a window this board doesn't have goes to the board.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || tracked || deleting) return;
    router.navigate(workspacePath(workspaceId), { replace: true });
  });
</script>

<svelte:head>
  <title>{tracked?.data.title ?? tracked?.data.repo ?? 'GitHub'} · Modelboard</title>
</svelte:head>

<ItemFullscreen>
  {#if tracked}
    <GithubWindow
      repo={tracked.data.repo}
      items={tracked.data.items}
      title={tracked.data.title}
      note={tracked.data.note}
      itemNotes={tracked.data.itemNotes}
      view={github.view(workspaceId, tracked.data.repo, tracked.data.items)}
      controls={null}
      onRefresh={() => {
        void github.refresh(workspaceId, tracked.data.repo, tracked.data.items);
      }}
      detail={(number: number) => github.detail(workspaceId, tracked.data.repo, number)}
      onDetailLoad={(number: number, updatedAt: string | null) => {
        void github.loadDetail(workspaceId, tracked.data.repo, number, updatedAt);
      }}
      diff={github.diffAccess(workspaceId, tracked.data.repo)}
      summaries={github.summaryAccess(workspaceId, tracked.data.repo)}
      onItemsChange={(items: number[]) => {
        board.setGithubItems(itemId, items);
      }}
      onTitleChange={(title: string) => {
        board.setGithubTitle(itemId, title);
      }}
      onBack={() => {
        backToBoard(router, workspaceId);
      }}
      onClose={remove}
    />
  {/if}
</ItemFullscreen>
