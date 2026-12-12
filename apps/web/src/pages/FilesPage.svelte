<script lang="ts">
  import type { ItemId, WorkspaceId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import FilesScreen from '../components/organisms/FilesScreen.svelte';
  import {
    getBoardStores,
    getDiffStores,
    getFilesStores,
    getRouter,
    getViewportStore,
  } from '../lib/state/context.ts';
  import { workspaceFilesActions, workspaceFilesData } from './workspaceFiles.ts';
  import { itemPath } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    /** The top bar: the workspace switcher. */
    header: Snippet;
  }

  let { workspaceId, header }: Props = $props();

  /** How often the changes are fetched again while the tab shows. */
  const CHANGES_POLL_MS = 5000;

  const boards = getBoardStores();
  const router = getRouter();
  const camera = getViewportStore();
  const filesStores = getFilesStores();
  const diffStores = getDiffStores();

  const board = $derived(boards.get(workspaceId));
  const fileStore = $derived(filesStores.get(workspaceId));
  const diffStore = $derived(diffStores.get(workspaceId));
  const files = $derived(workspaceFilesData(fileStore, diffStore));
  const actions = $derived(workspaceFilesActions(fileStore, diffStore));

  $effect(() => {
    const store = diffStore;
    const load = () => {
      store.refreshChanges();
    };
    load();
    const timer = setInterval(load, CHANGES_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  /** Shows the item full screen; Back returns to the Files tab. */
  function show(id: ItemId | null) {
    const item = id === null ? undefined : board.items.get(id);
    if (item) router.navigate(itemPath(workspaceId, item));
  }

  function openFile(path: string, line: number | null) {
    show(board.openFile(path, line, { beside: null, centre: camera.worldCentre }));
  }

  function openChange(path: string) {
    show(board.openDiffWindow(path, { beside: null, centre: camera.worldCentre }));
  }
</script>

<FilesScreen {header} {files} {actions} onOpenFile={openFile} onOpenChange={openChange} />
