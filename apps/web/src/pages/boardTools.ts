import {
  cellAt,
  centredRect,
  type ItemId,
  type ItemKind,
  type Point,
  type Rect,
} from '@modelboard/shared';
import { flushSync } from 'svelte';
import { focusActiveField } from '../lib/actions/keyboard.ts';
import { rectOf } from '../lib/core/boardUndo.ts';
import { cellHoles } from '../lib/core/slotLayout.ts';
import { stepWindow } from '../lib/core/windowOrder.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { AgentDefaults } from '../lib/state/boardStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import type { ViewportStore } from '../lib/state/viewportStore.svelte.ts';
import type { BoardCommands } from './boardCommands.ts';
import type { BoardNavigation, BoardScope } from './boardNavigation.ts';
import { agentUploadActions } from './fileUploads.ts';

/** Room left around the windows when Arrange fits them to the screen. */
const FIT_PADDING = 48;

export interface ToolsScope extends BoardScope {
  /** New agents' model, effort and account, from the workspace machine's settings. */
  readonly agentDefaults: AgentDefaults;
  /** The window last clicked or focused. */
  readonly activeId: ItemId | null;
}

export interface ToolsStores {
  readonly agents: AgentsStore;
  readonly uploads: UploadsStore;
  readonly camera: ViewportStore;
  readonly layout: LayoutStore;
}

/** The workspace page's actions that add or arrange windows: the tool rail and `BoardCommands`. */
export const boardTools = (
  scope: ToolsScope,
  { agents, uploads, camera, layout }: ToolsStores,
  nav: BoardNavigation,
  /** Sets the note whose text should take focus when it mounts. */
  autoFocus: (id: ItemId | null) => void,
) => {
  function createNote() {
    focusNote(scope.board.createNote(camera.worldCentre));
  }

  /** Large screens: a new note filling the empty slot at `rect`. */
  function createNoteIn(rect: Rect) {
    focusNote(scope.board.createNoteAt(rect));
  }

  function focusNote(id: ItemId | null) {
    if (!id) return;
    if (layout.compact) {
      nav.openItem(id);
      return;
    }
    autoFocus(id);
    // Mount and focus inside this input event, or mobile browsers won't open the keyboard.
    flushSync();
    autoFocus(null);
  }

  /**
   * Opens an agent window at `centre` (world coordinates): on small screens centred there in the
   * `windowSize` setting's size; on large screens in the empty slot there, or the first free one.
   */
  function createAgentAt(centre: Point) {
    const { board } = scope;
    if (layout.compact) {
      board.createAgent(centredRect(centre, board.newWindowSize('agent')), scope.agentDefaults);
      return;
    }
    const windows = [...board.items.values()].map((i) => ({ id: i.id, rect: rectOf(i), z: i.z }));
    const hole = cellHoles(cellAt(centre), windows).find(
      (h) =>
        centre.x >= h.x &&
        centre.x <= h.x + h.width &&
        centre.y >= h.y &&
        centre.y <= h.y + h.height,
    );
    createAgentIn(hole ?? board.freeRectNear(centre));
  }

  /** Large screens: a new chat filling the empty slot at `rect`, its composer focused. */
  function createAgentIn(rect: Rect) {
    const id = scope.board.createAgent(rect, scope.agentDefaults);
    const item = id === null ? undefined : scope.board.items.get(id);
    if (!item) return;
    nav.focusWindow(item);
    flushSync();
    // Inside the click's input event, so mobile browsers open the keyboard.
    focusActiveField();
  }

  function arrangeIntoScreens() {
    scope.board.arrangeIntoScreens();
  }

  const toolActions: Record<ItemKind, () => void> = {
    agent: () => {
      scope.board.createAgent(scope.board.freeRectNear(camera.worldCentre), scope.agentDefaults);
    },
    note: createNote,
    // No tool: agents open these.
    github: () => undefined,
    file: () => {
      const id = scope.board.createFile(camera.worldCentre);
      if (id && layout.compact) nav.openItem(id);
    },
    diff: () => {
      const id = scope.board.createDiff(camera.worldCentre);
      if (id && layout.compact) nav.openItem(id);
    },
  };

  function tidy() {
    scope.board.tidy();
  }

  function reflow() {
    const { width, height } = camera.size;
    const bounds = scope.board.reflow(width > 0 && height > 0 ? width / height : 1);
    if (bounds) camera.fitTo(bounds, FIT_PADDING);
  }

  function openFile(path: string) {
    const id = scope.board.openFile(path, null, { beside: null, centre: camera.worldCentre });
    if (id) nav.showItem(id);
  }

  function newChat(text: string, files: readonly File[] = []) {
    const { board } = scope;
    const id = board.createAgent(board.freeRectNear(camera.worldCentre), scope.agentDefaults);
    const item = id === null ? undefined : board.items.get(id);
    if (item?.kind !== 'agent') return;
    agents.setDraft(item.data.agentId, text);
    if (files.length > 0) {
      agentUploadActions(board, agents, uploads, scope.workspaceId, item.data.agentId).attach(
        files,
      );
    }
    if (layout.compact) {
      nav.openItem(item.id);
    } else {
      nav.focusWindow(item);
      flushSync();
    }
    // Inside the pick's input event, so mobile browsers open the keyboard.
    focusActiveField();
  }

  const commands: BoardCommands = {
    newAgent: toolActions.agent,
    newNote: toolActions.note,
    newFile: toolActions.file,
    newDiff: toolActions.diff,
    tidy,
    reflow,
    arrangeIntoScreens,
    openFile,
    showItem: nav.showItem,
    newChat,
    stepWindow: (step) => {
      nav.focusWindow(stepWindow(scope.board.items.values(), scope.activeId, step) ?? undefined);
    },
    zoomToWindow: () => {
      const { activeId } = scope;
      const item = activeId === null ? undefined : scope.board.items.get(activeId);
      if (layout.compact || !item) return false;
      camera.zoomToRect(item);
      return true;
    },
    returnFromZoom: () => !layout.compact && camera.returnFromZoom(),
    setLevel: (level) => {
      if (layout.compact) return false;
      camera.setLevel(level);
      return true;
    },
    moveCell: (cols, rows) => !layout.compact && camera.moveCell(cols, rows),
    undo: () => {
      if (!scope.board.canUndo) return false;
      scope.board.undo();
      return true;
    },
  };

  return {
    toolActions,
    createAgentAt,
    createAgentIn,
    createNoteIn,
    tidy,
    reflow,
    arrangeIntoScreens,
    commands,
  };
};
