<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import X from '@lucide/svelte/icons/x';
  import {
    FILE_SIDEBAR_DEFAULT,
    type FileSelection,
    type FileSidebar,
    type ItemId,
    type WorkspaceId,
  } from '@modelboard/shared';
  import IconButton from '../components/atoms/IconButton.svelte';
  import FileViewer from '../components/organisms/FileViewer.svelte';
  import ItemFullscreen from '../components/templates/ItemFullscreen.svelte';
  import { fileTitle } from '../lib/core/files.ts';
  import { workspacePath } from '../lib/routing/routes.ts';
  import {
    getBoardStores,
    getDiffStores,
    getFilesStores,
    getRouter,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import {
    workspaceFilesActions,
    workspaceFilesData,
    workspaceFolderName,
  } from './workspaceFiles.ts';
  import { backToBoard, itemPath } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    itemId: ItemId;
  }

  let { workspaceId, itemId }: Props = $props();

  const boards = getBoardStores();
  const router = getRouter();
  const workspaces = getWorkspacesStore();
  const filesStores = getFilesStores();
  const diffStores = getDiffStores();
  const camera = getViewportStore();

  const board = $derived(boards.get(workspaceId));
  const file = $derived.by(() => {
    const item = board.items.get(itemId);
    return item?.kind === 'file' ? item : null;
  });
  const fileStore = $derived(filesStores.get(workspaceId));
  const diffStore = $derived(diffStores.get(workspaceId));
  const files = $derived(workspaceFilesData(fileStore, diffStore));
  const actions = $derived(workspaceFilesActions(fileStore, diffStore));
  const rootName = $derived(workspaceFolderName(workspaces, workspaceId));

  // Set while this page closes its window and leaves, so the redirect below stays out of the way.
  let closing = false;

  /** Back to where the file was opened from (a chat, the board), or the board on a deep link. */
  function back() {
    if (router.from !== null) router.back();
    else backToBoard(router, workspaceId);
  }

  /** Pops the file out into a window beside this one and shows that one; Back returns here. */
  function openInNewWindow(path: string, line: number | null) {
    const id = board.openFileWindow(path, line, { beside: itemId, centre: camera.worldCentre });
    const item = id === null ? undefined : board.items.get(id);
    if (item) router.navigate(itemPath(workspaceId, item));
  }

  /** Shows the file's diff in a new diff window beside this one; Back returns here. */
  function openDiffWindow(path: string) {
    const id = board.openDiffWindow(path, { beside: itemId, centre: camera.worldCentre });
    const item = id === null ? undefined : board.items.get(id);
    if (item) router.navigate(itemPath(workspaceId, item));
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
      {files}
      {actions}
      path={file.data.path}
      line={file.data.line ?? null}
      selection={file.data.selection ?? null}
      onSelect={(selection: FileSelection | null) => {
        board.setFileSelection(itemId, selection);
      }}
      {rootName}
      onNavigate={(path: string, line: number | null) => {
        board.navigateFile(itemId, path, line);
      }}
      sidebar={file.data.sidebar ?? FILE_SIDEBAR_DEFAULT}
      onSidebar={(sidebar: FileSidebar) => {
        board.setFileSidebar(itemId, sidebar);
      }}
      onOpenInNewWindow={openInNewWindow}
      onOpenDiffWindow={openDiffWindow}
      shortcuts
      touch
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
