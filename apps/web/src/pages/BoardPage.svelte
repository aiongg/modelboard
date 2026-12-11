<script lang="ts">
  import type { ItemId, Point, Size } from '@modelboard/shared';
  import { flushSync } from 'svelte';
  import Button from '../components/atoms/Button.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import SyncStatus from '../components/molecules/SyncStatus.svelte';
  import ZoomControl from '../components/molecules/ZoomControl.svelte';
  import BoardCanvas from '../components/organisms/BoardCanvas.svelte';
  import StickyNote from '../components/organisms/StickyNote.svelte';
  import ToolRail from '../components/organisms/ToolRail.svelte';
  import BoardLayout from '../components/templates/BoardLayout.svelte';
  import { hasCommandModifier, isEditableTarget } from '../lib/actions/keyboard.ts';
  import { MAX_ZOOM, MIN_ZOOM, type Viewport } from '../lib/core/viewport.ts';
  import { getBoardStore, getViewportStore } from '../lib/state/context.ts';
  import { BOARD_TOOLS, type BoardToolId } from './boardTools.ts';

  const board = getBoardStore();
  const camera = getViewportStore();

  /** The note whose text should take focus when it mounts. */
  let focusItemId = $state<ItemId | null>(null);

  $effect(() => {
    if (board.board) camera.showBoard(board.board.id);
  });

  function createNote() {
    const id = board.createNote(camera.worldCentre);
    if (!id) return;
    focusItemId = id;
    // Mount and focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
    focusItemId = null;
  }

  const toolActions: Record<BoardToolId, () => void> = { note: createNote };

  function selectTool(id: BoardToolId) {
    toolActions[id]();
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.repeat || isEditableTarget(event.target) || hasCommandModifier(event)) return;
    const key = event.key.toLowerCase();
    const tool = BOARD_TOOLS.find((t) => t.shortcut.toLowerCase() === key);
    if (!tool) return;
    event.preventDefault();
    selectTool(tool.id);
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') board.flushPending();
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />
<svelte:document onvisibilitychange={onVisibilityChange} />

<BoardLayout>
  {#snippet canvas()}
    <BoardCanvas
      viewport={camera.viewport}
      onViewportChange={(viewport: Viewport) => {
        camera.set(viewport);
      }}
      onResize={(size: Size) => {
        camera.setSize(size);
      }}
    >
      {#each board.notes.values() as note (note.id)}
        <StickyNote
          {note}
          zoom={camera.zoom}
          autoFocus={note.id === focusItemId}
          onMove={(position: Point) => {
            board.moveNote(note.id, position);
          }}
          onMoveEnd={() => {
            board.commitMove(note.id);
          }}
          onTextChange={(text: string) => {
            board.editNoteText(note.id, text);
          }}
          onTextCommit={() => {
            board.commitText(note.id);
          }}
          onDelete={() => {
            board.deleteNote(note.id);
          }}
        />
      {/each}
    </BoardCanvas>
  {/snippet}

  {#snippet rail()}
    <ToolRail tools={BOARD_TOOLS} onSelect={selectTool} />
  {/snippet}

  {#snippet status()}
    <SyncStatus status={board.syncStatus} />
    <ZoomControl
      zoom={camera.zoom}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      onZoomIn={() => {
        camera.zoomIn();
      }}
      onZoomOut={() => {
        camera.zoomOut();
      }}
      onReset={() => {
        camera.resetZoom();
      }}
    />
  {/snippet}

  {#snippet notice()}
    {#if board.loadState.kind === 'loading'}
      <Panel role="status"><span class="notice-text">Loading board…</span></Panel>
    {:else if board.loadState.kind === 'failed'}
      <Panel role="alert">
        <span class="notice-text">Couldn't load the board: {board.loadState.message}</span>
        <Button
          variant="primary"
          onclick={() => {
            void board.load();
          }}
        >
          Retry
        </Button>
      </Panel>
    {/if}
  {/snippet}
</BoardLayout>

<style>
  .notice-text {
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
