<script lang="ts">
  import Trash from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import {
    centredRect,
    rectsOverlap,
    codeWidthColumns,
    type AgentId,
    type BoardItem,
    type ItemId,
    type ItemKind,
    type Point,
    type Rect,
    type Size,
    type WorkspaceId,
  } from '@modelboard/shared';
  import { flushSync, untrack } from 'svelte';
  import { cardLabel, cardTitle } from '../boardItems/cards.ts';
  import { BOARD_ITEM_KINDS, BOARD_TOOLS, itemCard, itemView } from '../boardItems/registry.ts';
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
  import {
    overviewScale as scaleForZoom,
    settleUiScale,
    uiScale as uiScaleForZoom,
  } from '../lib/core/overview.ts';
  import {
    NO_DWELL,
    dwellRemaining,
    stepDwell,
    type DropCandidate,
    type DwellState,
  } from '../lib/core/attachDrop.ts';
  import { focusActiveField, releaseFocusOutsideActive } from '../lib/actions/keyboard.ts';
  import { shortcutLabel, type Bindings, type ShortcutId } from '../lib/core/shortcuts.ts';
  import { stepWindow } from '../lib/core/windowOrder.ts';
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
    getFileGateway,
    getLayoutStore,
    getMachinesStore,
    getRouter,
    getDiffGateway,
    getGithubStore,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData } from './agentChat.ts';
  import type { BoardCommands } from './boardCommands.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { boardItemActions } from './boardActions.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { diffSource } from './diffSource.ts';
  import { fileSource, workspaceFolderName } from './fileSource.ts';
  import { agentChipView } from './itemChips.ts';
  import { itemPath, routedItem, type ItemRoute } from './itemRoutes.ts';
  import { undoMessage } from './undoMessages.ts';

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
  }

  let { workspaceId, focusRoute, bindings, mac, onCommands, onSearchFiles }: Props = $props();

  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const commands = getCommandsStore();
  const github = getGithubStore();
  const ITEM_LABELS: Record<ItemKind, string> = {
    agent: 'Agent window',
    note: 'Note',
    github: 'GitHub window',
    file: 'File window',
    diff: 'Diff window',
  };
  const camera = getViewportStore();
  const layout = getLayoutStore();
  const devicePrefs = getDevicePrefsStore();
  const router = getRouter();
  const fileGateway = getFileGateway();
  const workspaces = getWorkspacesStore();
  const diffGateway = getDiffGateway();
  const files = $derived(fileSource(fileGateway, diffGateway, workspaceId));
  const diff = $derived(diffSource(diffGateway, workspaceId));

  const board = $derived(boards.get(workspaceId));
  /** The instance the workspace lives on (`null`: this one); new agents take its defaults. */
  const machine = $derived(workspaces.machineOf(workspaceId));
  const agentDefaults = $derived(settings.of(machine).settings);
  const machines = getMachinesStore();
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

  /** Dropping a moved window on an agent window: dwell over it, then release to attach. */
  const FLASH_MS = 1000;
  let dwell = $state<DwellState>(NO_DWELL);
  /** The agent window showing why the last drop was refused. */
  let refused = $state<{ itemId: ItemId; text: string } | null>(null);
  let dwellTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let movingId: ItemId | null = null;
  let lastPoint: Point | null = null;
  let dragCancelled = false;

  const dropCandidates = (): DropCandidate[] =>
    [...board.items.values()]
      .filter((i) => i.kind === 'agent')
      .map((i) => ({ id: i.id, rect: i, z: i.z }));

  function stepDrop() {
    clearTimeout(dwellTimer);
    if (movingId === null) return;
    const now = performance.now();
    dwell = stepDwell(dwell, dragCancelled ? null : lastPoint, now, dropCandidates(), movingId);
    const wait = dwellRemaining(dwell, now);
    if (wait !== null) dwellTimer = setTimeout(stepDrop, wait);
  }

  function movePointer(itemId: ItemId, world: Point) {
    if (movingId !== itemId) {
      movingId = itemId;
      dragCancelled = false;
      dwell = NO_DWELL;
    }
    lastPoint = world;
    stepDrop();
  }

  function endMove(itemId: ItemId, release: boolean): boolean {
    const target = dwell.armed && release && movingId === itemId ? dwell.targetId : null;
    clearTimeout(dwellTimer);
    movingId = null;
    lastPoint = null;
    dwell = NO_DWELL;
    if (target === null) return false;
    const targetItem = board.items.get(target);
    if (targetItem?.kind !== 'agent') return false;
    if (itemActions.attachItem(targetItem.data.agentId, itemId)) {
      activeId = target;
    } else {
      const already = (agents.draftAttachments.get(targetItem.data.agentId) ?? []).some(
        (a) => a.itemId === itemId,
      );
      refused = { itemId: target, text: already ? 'Already attached' : "Can't attach" };
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        refused = null;
      }, FLASH_MS);
    }
    return true;
  }

  function dropHint(item: BoardItem): string | null {
    if (refused?.itemId === item.id) return refused.text;
    if (item.kind !== 'agent' || !dwell.armed || dwell.targetId !== item.id) return null;
    return `Attach to ${agents.get(item.data.agentId)?.title ?? 'agent'}`;
  }

  $effect(() => () => {
    clearTimeout(dwellTimer);
    clearTimeout(flashTimer);
  });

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
    agentChat: (id) =>
      agentChatData(agents, settings, board, commands, id, workspaceId, uploads, () => machine),
    agentActions: (id) =>
      agentChatActions(
        agents,
        board,
        commands,
        id,
        workspaceId,
        (itemId) => {
          focusWindow(board.items.get(itemId));
        },
        agentUploadActions(board, agents, uploads, workspaceId, id),
        chatFileLinks(board, workspaces, workspaceId, id, () => camera.worldCentre, showItem),
      ),
    onOpenItem: openItem,
    sourceAgentChip: (id) => agentChipView(board, agents, id),
    onFocusAgent: (id) => {
      focusWindow(agentItem(id));
    },
    get autoFocusId() {
      return autoFocusId;
    },
    onNoteText: (id, text) => {
      board.editNoteText(id, text);
    },
    onNoteColor: (id, color) => {
      board.setNoteColor(id, color);
    },
    onNoteCommit: (id) => {
      board.commitText(id);
    },
    get files() {
      return files;
    },
    get workspaceName() {
      return workspaceFolderName(workspaces, workspaceId);
    },
    onFileNavigate: (id, path, line) => {
      board.navigateFile(id, path, line);
    },
    onFileSidebar: (id, sidebar) => {
      board.setFileSidebar(id, sidebar);
    },
    onFileFitWidth: (id, target, viewer) => {
      board.fitFileWidth(id, target, viewer);
    },
    onFileFitDone: (id) => {
      board.setFileFit(id, false);
    },
    get codeColumns() {
      return codeWidthColumns(settings.settings.codeWidth);
    },
    onFileOpenInNewWindow: (id, path, line) => {
      const created = board.openFileWindow(path, line, { beside: id, centre: camera.worldCentre });
      if (created) showItem(created);
    },
    onFileOpenDiff: (id, path) => {
      const anchor = board.items.get(id);
      const created = board.openDiffWindow(path, {
        beside: id,
        centre: anchor ? { x: anchor.x, y: anchor.y } : camera.worldCentre,
      });
      if (created) showItem(created);
    },
    onFileSelect: (id, selection) => {
      board.setFileSelection(id, selection);
    },
    get diff() {
      return diff;
    },
    onDiffChange: (id, change) => {
      board.setDiffData(id, change);
    },
    onDiffOpenFile: (id, path) => {
      const anchor = board.items.get(id);
      const opened = board.openFile(path, null, {
        beside: id,
        centre: anchor ? { x: anchor.x, y: anchor.y } : camera.worldCentre,
      });
      if (opened !== null) showItem(opened);
    },
    onDelete: (id) => {
      board.deleteItem(id);
    },
    github: (repo, items) => github.view(workspaceId, repo, items),
    onGithubRefresh: (repo, items) => {
      void github.refresh(workspaceId, repo, items);
    },
    onGithubItems: (id, items) => {
      board.setGithubItems(id, items);
    },
  };

  /** Chat body text size in CSS pixels, read from its token. */
  function chatTextPx(): number {
    const probe = document.createElement('span');
    probe.style.fontSize = 'var(--text-chat)';
    document.body.append(probe);
    const px = Number.parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return px;
  }

  const chatPx = chatTextPx();
  /**
   * Large screens zoomed out too far to read a chat: above 1, windows show their previews laid
   * out this much larger. Null: too far out for content, so windows show their titles.
   */
  const overviewScale = $derived(layout.compact ? 1 : scaleForZoom(camera.zoom, chatPx));

  /** Large screens: how much larger windows lay out their UI, so chat text stays readable. */
  const uiScaleAt = (zoom: number): number => (layout.compact ? 1 : uiScaleForZoom(zoom, chatPx));
  /** The UI scale windows show. It follows the zoom once the zoom rests. */
  let uiScale = $state(untrack(() => uiScaleAt(camera.zoom)));
  /** The board the UI scale was set for: a board just shown takes its own scale at once. */
  let scaledBoard: string | null = null;
  $effect(() => {
    // Every zoom change restarts the wait, also where the target stays the same.
    const target = uiScaleAt(camera.zoom);
    // After the effect that shows the board's own viewport.
    const shownBoard = board.board?.id ?? null;
    if (shownBoard !== scaledBoard) {
      scaledBoard = shownBoard;
      uiScale = target;
      return;
    }
    const changedAt = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      const next = settleUiScale(uiScale, target, performance.now() - changedAt);
      if (next.wait === null) uiScale = next.scale;
      else timer = setTimeout(settle, next.wait);
    };
    untrack(settle);
    return () => {
      clearTimeout(timer);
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

  function removal(item: BoardItem): WindowRemoval {
    const run = () => {
      board.deleteItem(item.id);
    };
    if (item.kind === 'note') {
      const warning = item.data.text === '' ? null : 'Delete this note?';
      return { label: 'Delete note', icon: Trash, warning, confirmLabel: 'Delete', run };
    }
    if (item.kind === 'github') {
      return { label: 'Close GitHub window', icon: X, warning: null, confirmLabel: 'Close', run };
    }
    if (item.kind === 'diff') {
      return { label: 'Close diff window', icon: X, warning: null, confirmLabel: 'Close', run };
    }
    if (item.kind === 'file') {
      return { label: 'Close file window', icon: X, warning: null, confirmLabel: 'Close', run };
    }
    const busy = isBusy(itemContext.agentChat(item.data.agentId).agent.status);
    const warning = busy ? 'This agent is still working. Closing stops it.' : null;
    return { label: 'Close agent window', icon: X, warning, confirmLabel: 'Stop and close', run };
  }

  /** Shows a window: full screen on small screens, else pans to it and makes it active. */
  function showItem(id: ItemId) {
    if (layout.compact) {
      openItem(id);
      return;
    }
    focusWindow(board.items.get(id));
    // Keys typed next must not land in the window the user came from.
    flushSync();
    releaseFocusOutsideActive();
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
    board.createAgent(centredRect(centre, board.newWindowSize('agent')), agentDefaults);
  }

  const toolActions: Record<ItemKind, () => void> = {
    agent: () => {
      const size = board.newWindowSize('agent');
      board.createAgent(board.freeRectNear(camera.worldCentre, size), agentDefaults);
    },
    note: createNote,
    // No tool: agents open these.
    github: () => undefined,
    file: () => {
      const id = board.createFile(camera.worldCentre);
      if (id && layout.compact) openItem(id);
    },
    diff: () => {
      const id = board.createDiff(camera.worldCentre);
      if (id && layout.compact) openItem(id);
    },
  };

  const UNDO_MS = 8000;
  const FIT_PADDING = 48;
  /** An Undo chip for a few seconds after a step is recorded, while that step is the last one. */
  let offered = $state<{ id: number; message: string } | null>(null);
  const undoChip = $derived(board.undoTop?.id === offered?.id ? offered : null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  /** The newest undo step this page has seen; null until it has looked. */
  let seenUndo: number | null = null;

  function dismissUndo() {
    clearTimeout(undoTimer);
    offered = null;
  }

  $effect(() => {
    const top = board.undoTop;
    untrack(() => {
      const seen = seenUndo;
      seenUndo = Math.max(seen ?? 0, top?.id ?? 0);
      if (top === null || seen === null || top.id <= seen) return;
      const message = undoMessage(top, layout.compact);
      if (message === null) return;
      clearTimeout(undoTimer);
      offered = { id: top.id, message };
      undoTimer = setTimeout(dismissUndo, UNDO_MS);
    });
  });

  function tidy() {
    board.tidy();
  }

  function reflow() {
    const { width, height } = camera.size;
    const bounds = board.reflow(width > 0 && height > 0 ? width / height : 1);
    if (bounds) camera.fitTo(bounds, FIT_PADDING);
  }

  function undoLast() {
    if (undoChip) board.undo();
    dismissUndo();
  }

  $effect(() => () => {
    clearTimeout(undoTimer);
  });

  // The undo belongs to the board it was made on.
  $effect(() => {
    if (workspaceId) untrack(dismissUndo);
  });

  function openFile(path: string) {
    const id = board.openFile(path, null, { beside: null, centre: camera.worldCentre });
    if (id) showItem(id);
  }

  function newChat(text: string) {
    const size = board.newWindowSize('agent');
    const id = board.createAgent(board.freeRectNear(camera.worldCentre, size), agentDefaults);
    const item = id === null ? undefined : board.items.get(id);
    if (item?.kind !== 'agent') return;
    agents.setDraft(item.data.agentId, text);
    if (layout.compact) {
      openItem(item.id);
    } else {
      focusWindow(item);
      flushSync();
    }
    // Inside the pick's input event, so mobile browsers open the keyboard.
    focusActiveField();
  }

  const boardCommands: BoardCommands = {
    newAgent: toolActions.agent,
    newNote: toolActions.note,
    newFile: toolActions.file,
    newDiff: toolActions.diff,
    tidy,
    reflow,
    openFile,
    showItem,
    newChat,
    stepWindow: (step) => {
      focusWindow(stepWindow(board.items.values(), activeId, step) ?? undefined);
    },
    zoomToWindow: () => {
      const item = activeId === null ? undefined : board.items.get(activeId);
      if (layout.compact || !item) return false;
      camera.zoomToRect(item);
      return true;
    },
    returnFromZoom: () => !layout.compact && camera.returnFromZoom(),
    undo: () => {
      if (!board.canUndo) return false;
      board.undo();
      return true;
    },
  };

  $effect(() => {
    onCommands(boardCommands);
    return () => {
      onCommands(null);
    };
  });

  /** Escape while a window is dragged cancels the drag, before anything else sees the key. */
  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || movingId === null) return;
    event.preventDefault();
    dragCancelled = true;
    stepDrop();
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
          card={overviewScale === 1
            ? null
            : {
                label: cardLabel(item, itemContext),
                scale: overviewScale ?? 1,
                content: cardContent,
                title: overviewScale === null ? cardTitle(item, itemContext) : null,
              }}
          onCommit={() => {
            board.commit(item.id);
          }}
          onMovePointer={(world: Point) => {
            movePointer(item.id, world);
          }}
          onMoveEnd={(release: boolean) => endMove(item.id, release)}
          dropHint={dropHint(item)}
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
        toolActions[id]();
      }}
      onTidy={tidy}
      onReflow={reflow}
      onSearch={onSearchFiles}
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

  {#snippet toast()}
    {#if undoChip}
      <Panel role="status">
        <span class="notice-text">{undoChip.message}</span>
        <Button onclick={undoLast}>Undo</Button>
      </Panel>
    {/if}
  {/snippet}

  {#snippet banner()}
    {#if offlineMachine !== null}
      <Panel role="status">
        <span class="notice-text">
          {offlineMachine} is offline.
          {board.board
            ? 'Changes made here are kept and sent when it is back.'
            : 'Its board shows when it is back.'}
        </span>
      </Panel>
    {/if}
  {/snippet}

  {#snippet notice()}
    {#if offlineMachine !== null}
      <!-- The banner says why there is nothing to load. -->
    {:else if board.loadState.kind === 'loading'}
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
