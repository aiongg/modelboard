<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import X from '@lucide/svelte/icons/x';
  import type { DiffData, ItemId, WorkspaceId } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import DiffViewer from '../components/organisms/DiffViewer.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { filePath, workspacePath } from '../lib/routing/routes.ts';
  import { getBoardStores, getDiffGateway, getRouter } from '../lib/state/context.ts';
  import { diffSource } from './diffSource.ts';
  import { backToBoard } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    itemId: ItemId;
  }

  let { workspaceId, itemId }: Props = $props();

  const boards = getBoardStores();
  const router = getRouter();
  const gateway = getDiffGateway();

  const board = $derived(boards.get(workspaceId));
  const diff = $derived.by(() => {
    const item = board.items.get(itemId);
    return item?.kind === 'diff' ? item : null;
  });
  const source = $derived(diffSource(gateway, workspaceId));

  // Set while this page closes its window and leaves, so the redirect below stays out of the way.
  let closing = false;

  function back() {
    if (router.from !== null) router.back();
    else backToBoard(router, workspaceId);
  }

  function close() {
    closing = true;
    back();
    board.deleteItem(itemId);
  }

  // A link to a diff window this board doesn't have goes to the board.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || diff || closing) return;
    router.navigate(workspacePath(workspaceId), { replace: true });
  });
</script>

<svelte:head>
  <title>Diff · Modelboard</title>
</svelte:head>

<ItemFullscreen>
  {#if diff}
    <DiffViewer
      {source}
      data={diff.data}
      onChange={(change: Partial<DiffData>) => {
        board.setDiffData(itemId, change);
      }}
      onOpenFile={(path: string) => {
        const opened = board.openFile(path, null, {
          beside: itemId,
          centre: { x: diff.x, y: diff.y },
        });
        if (opened !== null) router.navigate(filePath(workspaceId, opened));
      }}
    >
      {#snippet leading()}
        <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={back} />
      {/snippet}
      {#snippet trailing()}
        <IconButton icon={X} label="Close diff window" size="sm" onclick={close} />
      {/snippet}
    </DiffViewer>
  {/if}
</ItemFullscreen>
