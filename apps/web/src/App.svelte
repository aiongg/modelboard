<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createHttpBoardGateway } from './lib/api/httpBoardGateway.ts';
  import { createHttpClient } from './lib/api/httpClient.ts';
  import { BoardStore } from './lib/state/boardStore.svelte.ts';
  import { setBoardStore, setViewportStore } from './lib/state/context.ts';
  import { ViewportStore } from './lib/state/viewportStore.svelte.ts';
  import { createLocalViewportStorage } from './lib/storage/localViewportStorage.ts';
  import { SaveQueue } from './lib/sync/saveQueue.ts';
  import BoardPage from './pages/BoardPage.svelte';

  // Composition root: the only place that picks concrete adapters.
  const gateway = createHttpBoardGateway(createHttpClient());
  const saveQueue = new SaveQueue({
    gateway,
    onPermanentFailure: (op, error) => {
      console.error(`Dropped ${op.kind} for ${op.noteId}`, error);
    },
  });
  const boardStore = new BoardStore(gateway, saveQueue);
  const viewportStore = new ViewportStore(createLocalViewportStorage());

  setBoardStore(boardStore);
  setViewportStore(viewportStore);
  void boardStore.load();

  onDestroy(() => {
    boardStore.dispose();
    saveQueue.dispose();
  });
</script>

<BoardPage />
