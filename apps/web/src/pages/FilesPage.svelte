<script lang="ts">
  import type { DiffFilesResponse, ItemId, WorkspaceId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import FilesScreen from '../components/organisms/FilesScreen.svelte';
  import {
    getBoardStores,
    getDiffGateway,
    getFileGateway,
    getRouter,
    getViewportStore,
  } from '../lib/state/context.ts';
  import { fileSource } from './fileSource.ts';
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
  const fileGateway = getFileGateway();
  const diffGateway = getDiffGateway();

  const board = $derived(boards.get(workspaceId));
  const source = $derived(fileSource(fileGateway, diffGateway, workspaceId));
  let changes = $state<DiffFilesResponse | null>(null);

  $effect(() => {
    const current = source;
    let live = true;
    changes = null;
    const load = () => {
      current.changes().then(
        (loaded) => {
          if (live) changes = loaded;
        },
        () => undefined,
      );
    };
    load();
    const timer = setInterval(load, CHANGES_POLL_MS);
    return () => {
      live = false;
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

<FilesScreen {header} {source} {changes} onOpenFile={openFile} onOpenChange={openChange} />
