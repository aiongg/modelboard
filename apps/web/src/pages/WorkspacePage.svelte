<script lang="ts">
  import Trash from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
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
  import type { WindowControls, WindowRemoval } from '../components/types.ts';
  import { isBusy } from '../lib/core/agentStatus.ts';
  import { hasCommandModifier, isEditableTarget } from '../lib/actions/keyboard.ts';
  import { MAX_ZOOM, MIN_ZOOM, screenToWorld, type Viewport } from '../lib/core/viewport.ts';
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
  import { boardItemActions } from './boardActions.ts';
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
  /** `attachItem` is what dropping a window onto an agent's window does. */
  const itemActions = $derived(boardItemActions(board, agents, camera));

  /** The window last clicked or focused; a press on empty board clears it. */
  let activeId = $state<ItemId | null>(null);

  /** Small screens: the window selected to move, resize or close it. */
  let selectedId = $state<ItemId | null>(null);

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
    if (!item || !itemActions.focusItem(item.id)) return false;
    activeId = item.id;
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
    agentChat: (id) => agentChatData(agents, settings, board, id, workspaceId),
    agentActions: (id) =>
      agentChatActions(agents, id, (itemId) => {
        focusWindow(board.items.get(itemId));
      }),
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

  function removal(item: BoardItem): WindowRemoval {
    const run = () => {
      board.deleteItem(item.id);
    };
    if (item.kind === 'note') {
      const warning = item.data.text === '' ? null : 'Delete this note?';
      return { label: 'Delete note', icon: Trash, warning, confirmLabel: 'Delete', run };
    }
    const busy = isBusy(itemContext.agentChat(item.data.agentId).agent.status);
    const warning = busy ? 'This agent is still working. Closing stops it.' : null;
    return { label: 'Close agent window', icon: X, warning, confirmLabel: 'Stop and close', run };
  }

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
      onEmptyTap={() => {
        selectedId = null;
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
          touch={layout.compact}
          selected={item.id === selectedId}
          removal={removal(item)}
          onSelect={() => {
            selectedId = item.id;
          }}
          onDeselect={() => {
            selectedId = null;
          }}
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
