<script lang="ts">
  import type {
    AgentId,
    BoardItem,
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
  import {
    centreOf,
    MAX_ZOOM,
    MIN_ZOOM,
    screenToWorld,
    type Viewport,
  } from '../lib/core/viewport.ts';
  import { centredRect } from '../lib/core/windowGeometry.ts';
  import { routePath } from '../lib/routing/routes.ts';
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
  import { itemPath, routedItem, type ItemRoute } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    /** Deep link to an item on a large screen: pan to its window and raise it. */
    focusRoute: ItemRoute | null;
  }

  let { workspaceId, focusRoute }: Props = $props();

  const boards = getBoardStores();
  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const camera = getViewportStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();

  const board = $derived(boards.get(workspaceId));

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

  function focusWindow(item: BoardItem | undefined): boolean {
    if (!item) return false;
    camera.centreOn(centreOf(item));
    board.bringToFront(item.id);
    activeId = item.id;
    board.commit(item.id);
    return true;
  }

  let focusedLink: string | null = null;
  $effect(() => {
    if (!focusRoute) {
      focusedLink = null;
      return;
    }
    const route = focusRoute;
    const link = routePath(route);
    if (focusedLink === link || !board.board || camera.size.width === 0) return;
    untrack(() => {
      if (focusWindow(routedItem(board.items, route))) focusedLink = link;
    });
  });

  const itemContext: BoardItemContext = {
    get compact() {
      return layout.compact;
    },
    agentChat: (id) => agentChatData(agents, settings, id, workspaceId),
    agentActions: (id) => agentChatActions(agents, id),
    onOpenItem: openItem,
    sourceAgentTitle: (id) => (agentItem(id) ? (agents.get(id)?.title ?? null) : null),
    onFocusAgent: (id) => {
      focusWindow(agentItem(id));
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

  function openItem(id: ItemId) {
    const item = board.items.get(id);
    if (!item) return;
    router.navigate(itemPath(workspaceId, item));
    // Mount inside this input event, so an editor that takes focus opens the mobile keyboard.
    flushSync();
  }

  function createNote() {
    const id = board.createNote(camera.worldCentre);
    if (!id) return;
    if (layout.compact) {
      openItem(id);
      return;
    }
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

  let pageVisible = $state(document.visibilityState === 'visible');

  function onVisibilityChange() {
    pageVisible = document.visibilityState === 'visible';
    if (!pageVisible) boards.flushPending();
  }

  // On large screens the user reads an agent in its active window: its finished turns are seen.
  $effect(() => {
    const item = activeId === null ? undefined : board.items.get(activeId);
    if (layout.compact || !pageVisible || item?.kind !== 'agent') return;
    const { agentId } = item.data;
    if ((agents.get(agentId)?.lastActivityAt ?? null) === null) return;
    untrack(() => {
      agents.markSeen(agentId);
    });
  });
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
