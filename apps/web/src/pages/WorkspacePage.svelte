<script lang="ts">
  import type {
    AgentId,
    ItemId,
    ItemKind,
    Point,
    Rect,
    Size,
    WorkspaceId,
  } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import { BOARD_ITEM_KINDS, BOARD_TOOLS, itemView } from '../boardItems/registry.ts';
  import type { BoardItemContext } from '../boardItems/types.ts';
  import Button from '../components/atoms/Button.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import SyncStatus from '../components/molecules/SyncStatus.svelte';
  import ZoomControl from '../components/molecules/ZoomControl.svelte';
  import BoardCanvas from '../components/organisms/BoardCanvas.svelte';
  import BoardWindow from '../components/organisms/BoardWindow.svelte';
  import ToolRail from '../components/organisms/ToolRail.svelte';
  import BoardLayout from '../components/templates/BoardLayout.svelte';
  import type { WindowControls } from '../components/types.ts';
  import { hasCommandModifier, isEditableTarget } from '../lib/actions/keyboard.ts';
  import { MAX_ZOOM, MIN_ZOOM, screenToWorld, type Viewport } from '../lib/core/viewport.ts';
  import { centredRect } from '../lib/core/windowGeometry.ts';
  import { agentPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getDevicePrefsStore,
    getLayoutStore,
    getRouter,
    getSettingsStore,
    getViewportStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData } from './agentChat.ts';
  import { boardItemActions } from './boardActions.ts';

  interface Props {
    workspaceId: WorkspaceId;
    /** Deep link to an agent on a large screen: pan to its window and raise it. */
    focusAgentId: AgentId | null;
  }

  let { workspaceId, focusAgentId }: Props = $props();

  const boards = getBoardStores();
  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const camera = getViewportStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();

  const board = $derived(boards.get(workspaceId));
  /** `attachItem` is what dropping a window onto an agent's window does. */
  const itemActions = $derived(boardItemActions(board, agents, camera));

  /** The window last clicked or focused; a press on empty board clears it. */
  let activeId = $state<ItemId | null>(null);

  /** The note whose text should take focus when it mounts. */
  let autoFocusId = $state<ItemId | null>(null);

  $effect(() => {
    board.ensureLoaded();
  });

  $effect(() => {
    if (board.board) camera.showBoard(board.board.id);
  });

  const agentItem = (agentId: AgentId) =>
    [...board.items.values()].find((i) => i.kind === 'agent' && i.data.agentId === agentId);

  function focusItemWindow(itemId: ItemId): boolean {
    if (!itemActions.focusItem(itemId)) return false;
    activeId = itemId;
    return true;
  }

  function focusAgentWindow(agentId: AgentId): boolean {
    const item = agentItem(agentId);
    return item ? focusItemWindow(item.id) : false;
  }

  let focusedLink: string | null = null;
  $effect(() => {
    if (!focusAgentId) {
      focusedLink = null;
      return;
    }
    const link = `${workspaceId}/${focusAgentId}`;
    if (focusedLink === link || !board.board || camera.size.width === 0) return;
    const id = focusAgentId;
    untrack(() => {
      if (focusAgentWindow(id)) focusedLink = link;
    });
  });

  const itemContext: BoardItemContext = {
    get compact() {
      return layout.compact;
    },
    agentChat: (id) => agentChatData(agents, settings, board, id, workspaceId),
    agentActions: (id) => agentChatActions(agents, id, focusItemWindow),
    onOpenAgent: (id) => {
      router.navigate(agentPath(workspaceId, id));
    },
    sourceAgentTitle: (id) => (agentItem(id) ? (agents.get(id)?.title ?? null) : null),
    onFocusAgent: (id) => {
      focusAgentWindow(id);
    },
    get autoFocusId() {
      return autoFocusId;
    },
    onNoteText: (id, text) => {
      board.editNoteText(id, text);
    },
    onNoteCommit: (id) => {
      board.commitText(id);
    },
    onDelete: (id) => {
      board.deleteItem(id);
    },
  };

  function createNote() {
    const id = board.createNote(camera.worldCentre);
    if (!id) return;
    autoFocusId = id;
    // Mount and focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
    autoFocusId = null;
  }

  /** Opens an agent window centred on `centre` (world coordinates), snapped to the grid. */
  function createAgent(centre: Point) {
    board.createAgent(centredRect(centre, BOARD_ITEM_KINDS.agent.defaultSize), settings.settings);
  }

  const toolActions: Record<ItemKind, () => void> = {
    agent: () => {
      createAgent(camera.worldCentre);
    },
    note: createNote,
  };

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.repeat || isEditableTarget(event.target) || hasCommandModifier(event)) return;
    const key = event.key.toLowerCase();
    const tool = BOARD_TOOLS.find((t) => t.shortcut.toLowerCase() === key);
    if (!tool) return;
    event.preventDefault();
    toolActions[tool.id]();
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') boards.flushPending();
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
      inputDevice={devicePrefs.inputDevice}
      onEmptyPress={() => {
        activeId = null;
      }}
      onDoubleClick={(point: Point) => {
        createAgent(screenToWorld(camera.viewport, point));
      }}
    >
      {#each board.items.values() as item (item.id)}
        {@const View = itemView(item)}
        <BoardWindow
          rect={item}
          z={item.z}
          minSize={BOARD_ITEM_KINDS[item.kind].minSize}
          zoom={camera.zoom}
          label={item.kind === 'agent' ? 'Agent window' : 'Note'}
          active={item.id === activeId}
          onRect={(rect: Rect) => {
            board.setRect(item.id, rect);
          }}
          onFront={() => {
            board.bringToFront(item.id);
          }}
          onActivate={() => {
            activeId = item.id;
          }}
          onCommit={() => {
            board.commit(item.id);
          }}
        >
          {#snippet children(controls: WindowControls)}
            <View {item} {controls} ctx={itemContext} />
          {/snippet}
        </BoardWindow>
      {/each}
    </BoardCanvas>
  {/snippet}

  {#snippet rail()}
    <ToolRail
      tools={BOARD_TOOLS}
      onSelect={(id: ItemKind) => {
        toolActions[id]();
      }}
    />
  {/snippet}

  {#snippet status()}
    <SyncStatus status={boards.syncStatus} />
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
