<script lang="ts">
  import {
    cellAt,
    cellContentRect,
    cellKey,
    cellOf,
    rectsOverlap,
    SLOT_GAP,
    type BoardItem,
    type Divider,
    type ItemId,
    type ItemKind,
    type Point,
    type Rect,
    type ScreenCell,
    type ScreenPreset,
    type Size,
    type WorkspaceId,
  } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import { cardLabel, cardTitle } from '../boardItems/cards.ts';
  import { BOARD_ITEM_KINDS, BOARD_TOOLS, itemCard, itemView } from '../boardItems/registry.ts';
  import CellMap from '../components/molecules/CellMap.svelte';
  import EmptySlot from '../components/molecules/EmptySlot.svelte';
  import LayoutMenu from '../components/molecules/LayoutMenu.svelte';
  import SlotDivider from '../components/molecules/SlotDivider.svelte';
  import SlotDropZone from '../components/molecules/SlotDropZone.svelte';
  import SlotTabs from '../components/molecules/SlotTabs.svelte';
  import LevelSwitch from '../components/molecules/LevelSwitch.svelte';
  import Notice from '../components/molecules/Notice.svelte';
  import SyncStatus from '../components/molecules/SyncStatus.svelte';
  import ZoomControl from '../components/molecules/ZoomControl.svelte';
  import BoardCanvas from '../components/organisms/BoardCanvas.svelte';
  import BoardWindow from '../components/organisms/BoardWindow.svelte';
  import ToolRail from '../components/organisms/ToolRail.svelte';
  import BoardLayout from '../components/templates/BoardLayout.svelte';
  import type { WindowControls, WindowMaximize } from '../components/types.ts';
  import { rectOf } from '../lib/core/boardUndo.ts';
  import {
    belowTabStrip,
    cellHoles,
    cellSlots,
    dividerLayout,
    dividerLabel,
    presetLayout,
    rectKey,
    TAB_STRIP_PX,
    tabGroups,
  } from '../lib/core/slotLayout.ts';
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
    worldToScreen,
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
  import { SlotDrag } from './slotDrag.svelte.ts';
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
  const slotDrag = new SlotDrag(() => board, {
    edgeMoves: () => level === 'work',
    toCanvas: (world) => worldToScreen(camera.viewport, world),
    canvasSize: () => camera.size,
    moveCell: (cols, rows) => camera.moveCell(cols, rows),
  });
  const undo = new UndoOffer();
  const undoChip = $derived(undo.chip(board.undoTop));

  $effect(() => () => {
    drop.dispose();
    slotDrag.dispose();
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

  /** Escape restores a maximized window before it steps out a level. */
  const boardCommands: BoardCommands = {
    ...tools.commands,
    returnFromZoom: () => {
      if (maximized) {
        maximizedId = null;
        return true;
      }
      return tools.commands.returnFromZoom();
    },
  };

  $effect(() => {
    onCommands(boardCommands);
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
    if (event.key !== 'Escape' || !(drop.moving || slotDrag.id !== null)) return;
    event.preventDefault();
    drop.cancel();
    slotDrag.cancel();
  }

  // ---- Slots (large screens) ------------------------------------------------------------

  const slotWindows = $derived(
    [...board.items.values()].map((i) => ({ id: i.id, rect: rectOf(i), z: i.z })),
  );

  /** Work: the window covering its cell, above the others. View state of this device only. */
  let maximizedId = $state<ItemId | null>(null);
  const maximized = $derived.by(() => {
    const item = maximizedId === null ? undefined : board.items.get(maximizedId);
    if (level !== 'work' || !item || cellKey(cellOf(item)) !== cellKey(camera.cell)) return null;
    return item;
  });

  function maximizeOf(item: BoardItem): WindowMaximize | null {
    if (level !== 'work') return null;
    const on = maximized?.id === item.id;
    return {
      on,
      toggle: () => {
        maximizedId = on ? null : item.id;
      },
    };
  }

  /** Slots holding several windows: a tab strip on top, only the front tab shown. */
  const groups = $derived(
    levels
      ? tabGroups(
          [...board.items.values()].map((i) => ({
            id: i.id,
            rect: rectOf(i),
            z: i.z,
            created: i.createdAt,
          })),
        )
      : [],
  );
  const behindTabs = $derived(
    new Set(groups.flatMap((g) => g.ids.filter((id) => id !== g.active))),
  );
  const tabbed = $derived(new Set(groups.flatMap((g) => g.ids)));
  /** The tab strips' UI scale: Work's like the windows, Scan's like the cards. */
  const stripScale = $derived(level === 'scan' ? cardContentScale : uiScale);
  /** World height of a tab strip; Overview shows none. */
  const stripHeight = $derived(
    level === 'work' || level === 'scan' ? TAB_STRIP_PX * stripScale : 0,
  );

  /** Work: the current cell's slots and their dividers, while no window covers it. */
  const workSlots = $derived(
    level === 'work' && !maximized ? cellSlots(slotWindows, camera.cell) : null,
  );
  /** A divider being dragged: where it is and every window's rect, not saved until released. */
  let dividerDrag = $state.raw<{
    index: number;
    position: number;
    rects: Map<ItemId, Rect>;
    label: string;
  } | null>(null);

  function moveDivider(index: number, divider: Divider, position: number) {
    if (!workSlots) return;
    const rects = dividerLayout(workSlots, divider, position);
    const slots = workSlots.slots.map((s, i) => {
      const id = s.ids[0];
      return (id === undefined ? undefined : rects.get(id)) ?? workSlots.slots[i]?.rect ?? s.rect;
    });
    const before = slots[divider.before[0] ?? -1];
    const at = before
      ? (divider.axis === 'vertical' ? before.x + before.width : before.y + before.height) +
        SLOT_GAP / 2
      : divider.position;
    dividerDrag = { index, position: at, rects, label: dividerLabel(slots, divider) };
  }

  function endDivider(release: boolean) {
    const done = dividerDrag;
    dividerDrag = null;
    if (release && done) board.applyLayout(done.rects, 'resize');
  }

  /** Work: the current cell's empty slots, with buttons for a new chat or note. */
  const emptySlots = $derived(
    level === 'work' && !maximized && slotDrag.id === null && board.board
      ? cellHoles(camera.cell, slotWindows)
      : [],
  );

  function applyPreset(preset: ScreenPreset) {
    maximizedId = null;
    board.applyLayout(presetLayout(slotWindows, camera.cell, preset), 'layout');
  }

  /** Where a window is drawn: lifted by a drag, maximized, mid divider drag, below its tabs. */
  function shownRect(item: BoardItem): Rect {
    if (maximized?.id === item.id) return cellContentRect(cellOf(item));
    const rect = dividerDrag?.rects.get(item.id) ?? rectOf(item);
    const placed = tabbed.has(item.id) && stripHeight > 0 ? belowTabStrip(rect, stripHeight) : rect;
    return slotDrag.liftedRect(item.id, placed) ?? placed;
  }

  function raiseTab(id: ItemId) {
    board.bringToFront(id);
    board.commit(id);
    activeId = id;
  }

  /** A window or tab drag moved: report it to the attach drop and, on large screens, the slots. */
  function dragMoved(id: ItemId, world: Point, delta: Point) {
    drop.move(id, world);
    if (levels) slotDrag.move(id, world, delta);
  }

  /** A window or tab drag ended: attach it to an agent, or place it in a slot. True if either. */
  function dragEnded(id: ItemId, release: boolean): boolean {
    const attached = drop.end(id, release);
    if (!levels) return attached;
    return slotDrag.end(id, release && !attached) || attached;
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
    {#if camera.level === 'work'}
      <LayoutMenu onPick={applyPreset} />
    {/if}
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
          rect={levels ? shownRect(item) : item}
          z={maximized?.id === item.id ? board.maxZ + 1 : item.z}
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
          onHeaderDoubleClick={() => {
            if (level === 'work') maximizeOf(item)?.toggle();
            else camera.zoomToRect(item);
          }}
          slots={levels}
          lifted={slotDrag.id === item.id}
          hidden={behindTabs.has(item.id)}
          maximize={maximizeOf(item)}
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
          onMovePointer={(world: Point, delta: Point) => {
            dragMoved(item.id, world, delta);
          }}
          onMoveEnd={(release: boolean) => dragEnded(item.id, release)}
          dropHint={drop.hint(item)}
        >
          {#snippet children(controls: WindowControls)}
            <View {item} {controls} ctx={itemContext} />
          {/snippet}
        </BoardWindow>
      {/each}
      {#if stripHeight > 0}
        {#each groups as group (rectKey(group.rect))}
          {@const front = board.items.get(group.active)}
          {#if front && maximized === null}
            <SlotTabs
              rect={{
                ...(dividerDrag?.rects.get(group.active) ?? group.rect),
                height: stripHeight,
              }}
              scale={stripScale}
              zoom={camera.zoom}
              z={front.z}
              tabs={group.ids.flatMap((id) => {
                const tab = board.items.get(id);
                if (!tab) return [];
                const { icon, title } = cardTitle(tab, itemContext);
                return [{ id, icon, title, active: id === group.active }];
              })}
              onPick={raiseTab}
              onDrag={dragMoved}
              onDragEnd={(id: ItemId, release: boolean) => {
                dragEnded(id, release);
                board.commit(id);
              }}
            />
          {/if}
        {/each}
      {/if}
      {#each emptySlots as rect (rectKey(rect))}
        <EmptySlot
          {rect}
          scale={uiScale}
          z={0}
          onNewChat={() => {
            tools.createAgentIn(rect);
          }}
          onNewNote={() => {
            tools.createNoteIn(rect);
          }}
        />
      {/each}
      {#if workSlots}
        {#each workSlots.dividers as divider, i (i)}
          <SlotDivider
            divider={dividerDrag?.index === i
              ? { ...divider, position: dividerDrag.position }
              : divider}
            zoom={camera.zoom}
            z={board.maxZ + 1}
            label={dividerDrag?.index === i ? dividerDrag.label : null}
            onMove={(position: number) => {
              moveDivider(i, divider, position);
            }}
            onEnd={endDivider}
          />
        {/each}
      {/if}
      {#if slotDrag.drop && !drop.armed}
        <SlotDropZone
          area={slotDrag.drop.area}
          landing={slotDrag.drop.landing}
          action={slotDrag.drop.action}
          zoom={camera.zoom}
          z={board.maxZ + 2}
        />
      {/if}
    </BoardCanvas>
  {/snippet}

  {#snippet rail()}
    <ToolRail
      tools={BOARD_TOOLS}
      keys={(id: ShortcutId) => shortcutLabel(bindings, id, mac)}
      onSelect={(id: ItemKind) => {
        tools.toolActions[id]();
      }}
      onTidy={levels ? undefined : tools.tidy}
      onReflow={levels ? undefined : tools.reflow}
      onArrangeScreens={levels ? tools.arrangeIntoScreens : undefined}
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
