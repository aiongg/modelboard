<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import X from '@lucide/svelte/icons/x';
  import type { FileSelection, ItemId, WorkspaceId } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import FileViewer from '../components/organisms/FileViewer.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { fileTitle } from '../lib/core/files.ts';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getBoardStores,
    getFileGateway,
    getRouter,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { fileSource, workspaceFolderName } from './fileSource.ts';
  import { backToBoard } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    itemId: ItemId;
  }

  let { workspaceId, itemId }: Props = $props();

  const boards = getBoardStores();
  const router = getRouter();
  const workspaces = getWorkspacesStore();
  const gateway = getFileGateway();

  const board = $derived(boards.get(workspaceId));
  const file = $derived.by(() => {
    const item = board.items.get(itemId);
    return item?.kind === 'file' ? item : null;
  });
  const source = $derived(fileSource(gateway, workspaceId));
  const rootName = $derived(workspaceFolderName(workspaces, workspaceId));

  // Set while this page closes its window and leaves, so the redirect below stays out of the way.
  let closing = false;

  /** Back to where the file was opened from (a chat, the board), or the board on a deep link. */
  function back() {
    if (router.from !== null) router.back();
    else backToBoard(router, workspaceId);
  }

  function close() {
    closing = true;
    back();
    board.deleteItem(itemId);
  }

  // A link to a file window this board doesn't have goes to the board.
  $effect(() => {
    if (board.loadState.kind !== 'ready' || file || closing) return;
    router.navigate(workspacePath(workspaceId), { replace: true });
  });
</script>

<svelte:head>
  <title>{fileTitle(file?.data.path ?? '', rootName)} · Modelboard</title>
</svelte:head>

<ItemFullscreen>
  {#if file}
    <FileViewer
      {source}
      path={file.data.path}
      line={file.data.line ?? null}
      selection={file.data.selection ?? null}
      onSelect={(selection: FileSelection | null) => {
        board.setFileSelection(itemId, selection);
      }}
      {rootName}
      onNavigate={(path: string) => {
        board.navigateFile(itemId, path);
      }}
    >
      {#snippet leading()}
        <IconButton icon={ArrowLeft} label="Back to the board" size="sm" onclick={back} />
      {/snippet}
      {#snippet trailing()}
        <IconButton icon={X} label="Close file window" size="sm" onclick={close} />
      {/snippet}
    </FileViewer>
  {/if}
</ItemFullscreen>
