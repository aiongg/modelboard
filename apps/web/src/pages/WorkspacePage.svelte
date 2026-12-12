<script lang="ts">
  import {
    cellAt,
    cellKey,
    rectsOverlap,
    type ItemId,
    type ItemKind,
    type Point,
    type Rect,
    type ScreenCell,
    type Size,
    type WorkspaceId,
  } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import { cardLabel, cardTitle } from '../boardItems/cards.ts';
  import { BOARD_ITEM_KINDS, BOARD_TOOLS, itemCard, itemView } from '../boardItems/registry.ts';
  import CellMap from '../components/molecules/CellMap.svelte';
  import LevelSwitch from '../components/molecules/LevelSwitch.svelte';
  import Notice from '../components/molecules/Notice.svelte';
  import SyncStatus from '../components/molecules/SyncStatus.svelte';
  import ZoomControl from '../components/molecules/ZoomControl.svelte';
  import BoardCanvas from '../components/organisms/BoardCanvas.svelte';
  import BoardWindow from '../components/organisms/BoardWindow.svelte';
  import ToolRail from '../components/organisms/ToolRail.svelte';
  import BoardLayout from '../components/templates/BoardLayout.svelte';
  import type { WindowControls } from '../components/types.ts';
  import {
    cellActivities,
    minimapRows,
    occupiedCells,
    scanZoom,
    workZoom,
    type BoardLevel,
    type LevelStep,
  } from '../lib/core/boardLevels.ts';
  import { cardScale, LEVEL_FACE, uiScale as uiScaleForZoom } from '../lib/core/overview.ts';
  import { shortcutLabel, type Bindings, type ShortcutId } from '../lib/core/shortcuts.ts';
  import {
    MAX_ZOOM,
    MIN_ZOOM,
    screenToWorld,
    visibleWorldRect,
    type Viewport,
  } from '../lib/core/viewport.ts';
  import { routePath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getUploadsStore,
    getDevicePrefsStore,
    getFilesStores,
    getLayoutStore,
    getMachinesStore,
    getRouter,
    getDiffStores,
    getGithubStore,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { quotaSources } from './agentChat.ts';
  import type { BoardCommands } from './boardCommands.ts';
  import { boardItemActions } from './boardActions.ts';
  import { ITEM_LABELS, boardItemContext, windowRemoval } from './boardItemContext.ts';
  import { boardNavigation } from './boardNavigation.ts';
  import { boardTools } from './boardTools.ts';
  import { workspaceFilesActions, workspaceFilesData } from './workspaceFiles.ts';
  import { routedItem, type ItemRoute } from './itemRoutes.ts';
  import { UndoOffer } from './undoOffer.svelte.ts';
  import { WindowDrop } from './windowDrop.svelte.ts';

  interface Props {
    workspaceId: WorkspaceId;
    /** Deep link to an item on a large screen: pan to its window and raise it. */
    focusRoute: ItemRoute | null;
    bindings: Bindings;
    mac: boolean;
    /** Called with the board's commands once mounted, and with null when it goes. */
    onCommands: (commands: BoardCommands | null) => void;
    /** The tool rail's Go to file button. */
    onSearchFiles: () => void;
    /** Called with the board's controls for the top bar (large screens), and null when none. */
    onTopBar: (bar: Snippet | null) => void;
  }

  let { workspaceId, focusRoute, bindings, mac, onCommands, onSearchFiles, onTopBar }: Props =
    $props();

  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const commands = getCommandsStore();
  const github = getGithubStore();
  const camera = getViewportStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();
  const filesStores = getFilesStores();
  const workspaces = getWorkspacesStore();
  const diffStores = getDiffStores();
  const fileStore = $derived(filesStores.get(workspaceId));
  const diffStore = $derived(diffStores.get(workspaceId));
  const files = $derived(workspaceFilesData(fileStore, diffStore));
  const fileActions = $derived(workspaceFilesActions(fileStore, diffStore));

  const board = $derived(boards.get(workspaceId));
  /** The instance the workspace lives on (`null`: this one); new agents take its defaults. */
  const machine = $derived(workspaces.machineOf(workspaceId));
  const agentDefaults = $derived(settings.of(machine).settings);
  const machines = getMachinesStore();
  const quotaFrom = quotaSources(machines);
  /** Name of the workspace's machine while it can't be reached. */
  const offlineMachine = $derived.by(() => {
    if (machine === null || !machines.loaded) return null;
    const summary = machines.get(machine);
    return summary?.online === true ? null : (summary?.name ?? machine);
  });
  /** `attachItem` is what dropping a window onto an agent's window does. */
  const itemActions = $derived(boardItemActions(board, agents, camera));

  /** The window last clicked or focused; a press on empty board clears it. */
  let activeId = $state<ItemId | null>(null);

  /** Small screens: the window selected to move, resize or close it. */
  let selectedId = $state<ItemId | null>(null);

  /** The note whose text should take focus when it mounts. */
  let autoFocusId = $state<ItemId | null>(null);

  /** What the page's helpers read, each on use. */
  const scope = {
    get workspaceId() {
      return workspaceId;
    },
    get board() {
      return board;
    },
    get machine() {
      return machine;
    },
    get agentDefaults() {
      return agentDefaults;
    },
    get files() {
      return files;
    },
    get fileActions() {
      return fileActions;
    },
    get diffStore() {
      return diffStore;
    },
    get activeId() {
      return activeId;
    },
    get autoFocusId() {
      return autoFocusId;
    },
  };

  const activate = (id: ItemId) => {
    activeId = id;
  };
  const nav = boardNavigation(scope, layout, router, () => itemActions, activate);
  const itemContext = boardItemContext(
    scope,
    { agents, settings, commands, uploads, workspaces, github, layout, camera, quotaFrom },
    nav,
  );
  const tools = boardTools(scope, { agents, uploads, camera, layout }, nav, (id) => {
    autoFocusId = id;
  });
  const drop = new WindowDrop(
    () => board,
    agents,
    (agentId, itemId) => itemActions.attachItem(agentId, itemId),
    activate,
  );
  const undo = new UndoOffer();
  const undoChip = $derived(undo.chip(board.undoTop));

  $effect(() => () => {
    drop.dispose();
  });

  $effect(() => {
    board.ensureLoaded();
  });

  $effect(() => {
    if (board.board) camera.showBoard(board.board.id);
  });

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
      if (nav.focusWindow(routedItem(board.items, route))) focusedLink = link;
    });
  });

  /** Large screens show the board at levels; small screens pan and zoom freely. */
  const levels = $derived(!layout.compact);
  const level = $derived<BoardLevel | null>(levels ? camera.level : null);

  $effect(() => {
    camera.useLevels(levels ? () => occupiedCells(board.items.values()) : null);
  });

  /** What windows show: their UI in Work and on small screens, cards in Scan, titles in Overview. */
  const face = $derived(level === null ? 'live' : LEVEL_FACE[level]);
  /**
   * Large screens: how much larger windows lay out their UI, so text keeps its size in Work.
   * From the level's zoom, not the camera's, so nothing reflows while the camera glides.
   */
  const uiScale = $derived(levels ? uiScaleForZoom(workZoom(camera.size)) : 1);
  /** How much larger Scan's cards lay out their content, for text of `CARD_TEXT_PX`. */
  const cardContentScale = $derived(cardScale(scanZoom(camera.size)));

  /** The cells holding windows, and the most urgent agent activity in each. */
  const occupied = $derived(occupiedCells(board.items.values()));
  const cellActivity = $derived(
    cellActivities(
      [...board.items.values()].flatMap((item) => {
        const agent = item.kind === 'agent' ? agents.get(item.data.agentId) : undefined;
        return agent ? [{ rect: item, activity: agents.activity(agent) }] : [];
      }),
    ),
  );
  const minimap = $derived(minimapRows(occupied, camera.cell));

  $effect(() => {
    onTopBar(levels ? topBar : null);
    return () => {
      onTopBar(null);
    };
  });

  /** What is on screen and half a screen around it: windows there take a new UI scale. */
  const nearView = $derived.by(() => {
    const seen = visibleWorldRect(camera.viewport, camera.size);
    return {
      x: seen.x - seen.width / 2,
      y: seen.y - seen.height / 2,
      width: seen.width * 2,
      height: seen.height * 2,
    };
  });

  $effect(() => {
    const top = board.undoTop;
    untrack(() => {
      undo.see(top, layout.compact);
    });
  });

  function undoLast() {
    if (undoChip) board.undo();
    undo.dismiss();
  }

  $effect(() => () => {
    undo.dispose();
  });

  // The undo belongs to the board it was made on.
  $effect(() => {
    if (workspaceId)
      untrack(() => {
        undo.dismiss();
      });
  });

  $effect(() => {
    onCommands(tools.commands);
    return () => {
      onCommands(null);
    };
  });

  const LEVEL_SHORTCUTS: Readonly<Record<BoardLevel, ShortcutId>> = {
    work: 'levelWork',
    scan: 'levelScan',
    overview: 'levelOverview',
  };

  /** Escape while a window is dragged cancels the drag, before anything else sees the key. */
  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !drop.moving) return;
    event.preventDefault();
    drop.cancel();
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

{#snippet topBar()}
  <div class="levels">
    <CellMap
      rows={minimap}
      activity={(cell: ScreenCell) => cellActivity.get(cellKey(cell)) ?? 'idle'}
      onPick={(cell: ScreenCell) => {
        camera.workOn(cell);
      }}
    />
    <LevelSwitch
      level={camera.level}
      keys={(option: BoardLevel) => shortcutLabel(bindings, LEVEL_SHORTCUTS[option], mac)}
      onPick={(option: BoardLevel) => {
        camera.setLevel(option);
      }}
    />
  </div>
{/snippet}

<svelte:window onkeydowncapture={onWindowKeydown} />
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
      {level}
      onLevelStep={(step: LevelStep, point: Point | null) => {
        camera.stepLevel(step, point);
      }}
      onMoveCell={(cols: number, rows: number) => {
        camera.moveCell(cols, rows);
      }}
      onEmptyPress={() => {
        activeId = null;
      }}
      onEmptyTap={(point: Point) => {
        selectedId = null;
        // Scan and Overview: a click on a cell's empty area works on that cell.
        if (level === 'scan' || level === 'overview') {
          camera.workOn(cellAt(screenToWorld(camera.viewport, point)));
        }
      }}
      onDoubleClick={(point: Point) => {
        if (level === null || level === 'work') {
          tools.createAgentAt(screenToWorld(camera.viewport, point));
        }
      }}
    >
      {#each board.items.values() as item (item.id)}
        {@const View = itemView(item)}
        {@const Card = itemCard(item)}
        {#snippet cardContent(controls: WindowControls)}
          <Card {item} {controls} ctx={itemContext} />
        {/snippet}
        <BoardWindow
          rect={item}
          z={item.z}
          minSize={BOARD_ITEM_KINDS[item.kind].minSize}
          zoom={camera.zoom}
          {uiScale}
          nearView={rectsOverlap(item, nearView)}
          label={ITEM_LABELS[item.kind]}
          active={item.id === activeId}
          touch={layout.compact}
          selected={item.id === selectedId}
          removal={windowRemoval(item, itemContext)}
          onSelect={() => {
            selectedId = item.id;
          }}
          onDeselect={() => {
            selectedId = null;
          }}
          onRect={(rect: Rect) => {
            board.setRect(item.id, rect);
          }}
          neighbours={() => [...board.items.values()].filter((other) => other.id !== item.id)}
          onFront={() => {
            board.bringToFront(item.id);
          }}
          onActivate={() => {
            activeId = item.id;
          }}
          onZoomTo={() => {
            camera.zoomToRect(item);
          }}
          card={face === 'live'
            ? null
            : {
                label: cardLabel(item, itemContext),
                scale: cardContentScale,
                content: cardContent,
                title: face === 'title' ? cardTitle(item, itemContext) : null,
              }}
          onCommit={() => {
            board.commit(item.id);
          }}
          onMovePointer={(world: Point) => {
            drop.move(item.id, world);
          }}
          onMoveEnd={(release: boolean) => drop.end(item.id, release)}
          dropHint={drop.hint(item)}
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
      keys={(id: ShortcutId) => shortcutLabel(bindings, id, mac)}
      onSelect={(id: ItemKind) => {
        tools.toolActions[id]();
      }}
      onTidy={tools.tidy}
      onReflow={tools.reflow}
      onSearch={onSearchFiles}
    />
  {/snippet}

  {#snippet status()}
    <SyncStatus status={boards.syncStatus} />
    {#if !levels}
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
    {/if}
  {/snippet}

  {#snippet toast()}
    {#if undoChip}
      <Notice role="status" text={undoChip.message} action={{ label: 'Undo', run: undoLast }} />
    {/if}
  {/snippet}

  {#snippet banner()}
    {#if offlineMachine !== null}
      <Notice
        role="status"
        text={`${offlineMachine} is offline. ${
          board.board
            ? 'Changes made here are kept and sent when it is back.'
            : 'Its board shows when it is back.'
        }`}
      />
    {/if}
  {/snippet}

  {#snippet notice()}
    {#if offlineMachine !== null}
      <!-- The banner says why there is nothing to load. -->
    {:else if board.loadState.kind === 'loading'}
      <Notice role="status" text="Loading board…" />
    {:else if board.loadState.kind === 'failed'}
      <Notice
        role="alert"
        text={`Couldn't load the board: ${board.loadState.message}`}
        action={{
          label: 'Retry',
          primary: true,
          run: () => {
            void board.load();
          },
        }}
      />
    {/if}
  {/snippet}
</BoardLayout>

<style>
  .levels {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding-left: var(--space-2);
  }
</style>
