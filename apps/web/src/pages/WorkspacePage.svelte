<script lang="ts">
  import Trash from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import {
    centredRect,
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
  import { BOARD_ITEM_KINDS, BOARD_TOOLS, itemCard, itemView } from '../boardItems/registry.ts';
  import type { BoardItemContext } from '../boardItems/types.ts';
  import Button from '../components/atoms/Button.svelte';
  import Panel from '../components/atoms/Panel.svelte';
  import SyncStatus from '../components/molecules/SyncStatus.svelte';
  import ZoomControl from '../components/molecules/ZoomControl.svelte';
  import BoardCanvas from '../components/organisms/BoardCanvas.svelte';
  import BoardWindow from '../components/organisms/BoardWindow.svelte';
  import QuickOpen from '../components/organisms/QuickOpen.svelte';
  import ToolRail from '../components/organisms/ToolRail.svelte';
  import BoardLayout from '../components/templates/BoardLayout.svelte';
  import type { WindowControls, WindowRemoval } from '../components/types.ts';
  import { isBusy } from '../lib/core/agentStatus.ts';
  import { overviewBelowZoom } from '../lib/core/overview.ts';
  import {
    NO_DWELL,
    dwellRemaining,
    stepDwell,
    type DropCandidate,
    type DwellState,
  } from '../lib/core/attachDrop.ts';
  import { hasCommandModifier, isEditableTarget, isOverlayOpen } from '../lib/actions/keyboard.ts';
  import { MAX_ZOOM, MIN_ZOOM, screenToWorld, type Viewport } from '../lib/core/viewport.ts';
  import { routePath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getUploadsStore,
    getDevicePrefsStore,
    getFileGateway,
    getLayoutStore,
    getRouter,
    getDiffGateway,
    getGithubStore,
    getSettingsStore,
    getViewportStore,
    getWorkspacesStore,
  } from '../lib/state/context.ts';
  import { agentChatActions, agentChatData } from './agentChat.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import { boardItemActions } from './boardActions.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { diffSource } from './diffSource.ts';
  import { fileSource, workspaceFolderName } from './fileSource.ts';
  import { agentChipView } from './itemChips.ts';
  import { itemPath, routedItem, type ItemRoute } from './itemRoutes.ts';

  interface Props {
    workspaceId: WorkspaceId;
    /** Deep link to an item on a large screen: pan to its window and raise it. */
    focusRoute: ItemRoute | null;
  }

  let { workspaceId, focusRoute }: Props = $props();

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
  const files = $derived(fileSource(fileGateway, workspaceId));
  const diffGateway = getDiffGateway();
  const diff = $derived(diffSource(diffGateway, workspaceId));

  const board = $derived(boards.get(workspaceId));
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
    agentChat: (id) => agentChatData(agents, settings, board, commands, id, workspaceId, uploads),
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
        chatFileLinks(board, workspaces, workspaceId, id, () => camera.worldCentre, showFileWindow),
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
    onFileNavigate: (id, path) => {
      board.navigateFile(id, path);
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
      if (opened !== null) showFileWindow(opened);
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

  const overviewBelow = overviewBelowZoom(chatTextPx());
  /** Large screens zoomed out too far to read a chat: windows show overview cards. */
  const overview = $derived(!layout.compact && camera.zoom < overviewBelow);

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

  /** A file window now shows what the user asked for: open it full screen, or focus it. */
  function showFileWindow(id: ItemId) {
    if (layout.compact) openItem(id);
    else focusWindow(board.items.get(id));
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
      const size = BOARD_ITEM_KINDS.agent.defaultSize;
      board.createAgent(board.freeRectNear(camera.worldCentre, size), settings.settings);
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
  /** The last Tidy or Reflow and where the windows were before it; an Undo chip for a few seconds. */
  let undo = $state<{ message: string; previous: Map<ItemId, Rect> } | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  function dismissUndo() {
    clearTimeout(undoTimer);
    undo = null;
  }

  function offerUndo(message: string, previous: Map<ItemId, Rect>) {
    clearTimeout(undoTimer);
    undo = { message, previous };
    undoTimer = setTimeout(dismissUndo, UNDO_MS);
  }

  function tidy() {
    const previous = board.tidy();
    if (previous) offerUndo('Windows tidied', previous);
  }

  function reflow() {
    const { width, height } = camera.size;
    const result = board.reflow(width > 0 && height > 0 ? width / height : 1);
    if (!result) return;
    camera.fitTo(result.bounds, FIT_PADDING);
    offerUndo('Windows arranged by agent', result.previous);
  }

  function undoArrange() {
    if (!undo) return;
    board.restoreRects(undo.previous);
    dismissUndo();
  }

  $effect(() => () => {
    clearTimeout(undoTimer);
  });

  // The undo belongs to the board it was made on.
  $effect(() => {
    if (workspaceId) untrack(dismissUndo);
  });

  let quickOpen = $state(false);

  function pickFile(path: string) {
    quickOpen = false;
    const id = board.openFile(path, null, { beside: null, centre: camera.worldCentre });
    if (id) showFileWindow(id);
  }

  /**
   * Escape cancels a window drag, or else returns from a zoom to a window. This listens last, so
   * whatever else took the key has marked it.
   */
  function onEscapeKey(event: KeyboardEvent) {
    if (movingId !== null) {
      event.preventDefault();
      dragCancelled = true;
      stepDrop();
      return;
    }
    if (layout.compact || event.defaultPrevented || event.repeat || event.isComposing) return;
    // A text input or an open dialog uses Escape itself, without marking it.
    if (event.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return;
    if (camera.returnFromZoom()) event.preventDefault();
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      quickOpen = true;
      return;
    }
    if (event.key === 'Escape') {
      onEscapeKey(event);
      return;
    }
    if (event.repeat || isEditableTarget(event.target) || hasCommandModifier(event)) return;
    // By key position: Shift+2 types a different character on each layout.
    if (event.shiftKey && event.code === 'Digit2') {
      const item = activeId === null ? undefined : board.items.get(activeId);
      if (layout.compact || !item || isOverlayOpen()) return;
      event.preventDefault();
      camera.zoomToRect(item);
      return;
    }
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
          card={overview ? itemCard(item, itemContext) : null}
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
      onSelect={(id: ItemKind) => {
        toolActions[id]();
      }}
      onTidy={tidy}
      onReflow={reflow}
      onSearch={() => {
        quickOpen = true;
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

  {#snippet toast()}
    {#if undo}
      <Panel role="status">
        <span class="notice-text">{undo.message}</span>
        <Button onclick={undoArrange}>Undo</Button>
      </Panel>
    {/if}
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

<QuickOpen
  open={quickOpen}
  load={() => files.all()}
  onPick={pickFile}
  onClose={() => {
    quickOpen = false;
  }}
/>

<style>
  .notice-text {
    padding: 0 var(--space-3);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
