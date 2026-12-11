<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createHttpAuthGateway } from './lib/api/httpAuthGateway.ts';
  import { createHttpBoardGateway } from './lib/api/httpBoardGateway.ts';
  import { createHttpClient } from './lib/api/httpClient.ts';
  import { AuthStore } from './lib/state/authStore.svelte.ts';
  import { BoardStore } from './lib/state/boardStore.svelte.ts';
  import { setAuthStore, setBoardStore, setViewportStore } from './lib/state/context.ts';
  import { ViewportStore } from './lib/state/viewportStore.svelte.ts';
  import { createLocalViewportStorage } from './lib/storage/localViewportStorage.ts';
  import { SaveQueue } from './lib/sync/saveQueue.ts';
  import BoardPage from './pages/BoardPage.svelte';
  import LoginPage from './pages/LoginPage.svelte';

  // Composition root: the only place that picks concrete adapters.
  const http = createHttpClient({
    onUnauthorized: () => {
      authStore.markSignedOut();
    },
  });
  const authStore = new AuthStore(createHttpAuthGateway(http));
  const gateway = createHttpBoardGateway(http);
  const saveQueue = new SaveQueue({
    gateway,
    onPermanentFailure: (op, error) => {
      console.error(`Dropped ${op.kind} for ${op.noteId}`, error);
    },
  });
  const boardStore = new BoardStore(gateway, saveQueue);
  const viewportStore = new ViewportStore(createLocalViewportStorage());

  setAuthStore(authStore);
  setBoardStore(boardStore);
  setViewportStore(viewportStore);
  void authStore.check();

  const signedIn = $derived(authStore.state.kind === 'authenticated');
  $effect(() => {
    if (signedIn) void boardStore.load();
  });

  onDestroy(() => {
    boardStore.dispose();
    saveQueue.dispose();
  });
</script>

{#if signedIn}
  <BoardPage />
{:else}
  <LoginPage />
{/if}
