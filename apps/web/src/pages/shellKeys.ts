import {
  focusActiveField,
  isActivatable,
  isEditableTarget,
  isOverlayOpen,
  leaveField,
} from '../lib/actions/keyboard.ts';
import { matchShortcut, tabNumber, type Bindings, type ShortcutId } from '../lib/core/shortcuts.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import { isOverlayRoute } from '../lib/routing/routes.ts';
import type { Tab } from '../lib/routing/tabs.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import type { BoardCommands } from './boardCommands.ts';
import { backFromChat, backToBoard, type ItemRoute } from './itemRoutes.ts';

export interface ShellKeyDeps {
  readonly router: Router;
  readonly workspaces: WorkspacesStore;
  readonly bindings: Bindings;
  readonly mac: boolean;
  /** The shown board's commands, while its page is mounted. */
  readonly boardCommands: () => BoardCommands | null;
  /** The item shown full screen. */
  readonly fullscreen: () => ItemRoute | null;
  /** Small screens' tab; null on large screens. */
  readonly tab: () => Tab | null;
  readonly openOmni: (initialQuery: string) => void;
  readonly selectWorkspace: (id: string) => void;
}

/** The shell's window `keydown` listener: every global shortcut. */
export const shellKeydown = (deps: ShellKeyDeps): ((event: KeyboardEvent) => void) => {
  const { router, workspaces, bindings, mac } = deps;

  /** Runs a board command; false when no board is on screen or the command did nothing. */
  const onBoard = (run: (commands: BoardCommands) => boolean): boolean => {
    const commands = deps.boardCommands();
    if (!commands || deps.fullscreen()) return false;
    const tab = deps.tab();
    if (tab !== null && tab !== 'board') return false;
    return run(commands);
  };

  /**
   * Escape: out of a text field, else out of the item shown full screen, else a board level up
   * (small screens: back from a zoom to a window).
   */
  const escapeKey = (target: EventTarget | null): boolean => {
    if (target instanceof HTMLElement && isEditableTarget(target)) {
      leaveField(target);
      return true;
    }
    const fullscreen = deps.fullscreen();
    if (fullscreen) {
      if (fullscreen.kind === 'agent') backFromChat(router, fullscreen.workspaceId);
      else backToBoard(router, fullscreen.workspaceId);
      return true;
    }
    return onBoard((board) => board.returnFromZoom());
  };

  /** True when the shortcut did something, so the key's default action is dropped. */
  const runShortcut = (id: ShortcutId, target: EventTarget | null): boolean => {
    const tab = tabNumber(id);
    if (tab !== null) {
      const workspace = workspaces.tabs[tab - 1];
      if (workspace) deps.selectWorkspace(workspace.id);
      return workspace !== undefined;
    }
    switch (id) {
      case 'omniSearch':
      case 'omniSearchSlash':
        deps.openOmni('');
        return true;
      case 'goToFile':
        deps.openOmni('/');
        return true;
      case 'newAgent':
        return onBoard((board) => {
          board.newAgent();
          return true;
        });
      case 'newNote':
        return onBoard((board) => {
          board.newNote();
          return true;
        });
      case 'newFile':
        return onBoard((board) => {
          board.newFile();
          return true;
        });
      case 'newDiff':
        return onBoard((board) => {
          board.newDiff();
          return true;
        });
      case 'previousWindow':
      case 'nextWindow':
        return onBoard((board) => {
          board.stepWindow(id === 'nextWindow' ? 1 : -1);
          return true;
        });
      case 'zoomToWindow':
        return onBoard((board) => board.zoomToWindow());
      case 'levelWork':
        return onBoard((board) => board.setLevel('work'));
      case 'levelScan':
        return onBoard((board) => board.setLevel('scan'));
      case 'levelOverview':
        return onBoard((board) => board.setLevel('overview'));
      case 'screenLeft':
        return onBoard((board) => board.moveCell(-1, 0));
      case 'screenRight':
        return onBoard((board) => board.moveCell(1, 0));
      case 'screenUp':
        return onBoard((board) => board.moveCell(0, -1));
      case 'screenDown':
        return onBoard((board) => board.moveCell(0, 1));
      case 'undo':
        return onBoard((board) => board.undo());
      case 'focusField':
        return !isActivatable(target) && focusActiveField();
      case 'escape':
        return escapeKey(target);
      default:
        return false;
    }
  };

  return (event: KeyboardEvent) => {
    // Taken by the focused control (a list, an editor), or a dialog, popover, menu, the
    // settings screen or history has the keys.
    if (event.defaultPrevented || isOverlayOpen() || isOverlayRoute(router.route)) return;
    const typing = isEditableTarget(event.target);
    const id = matchShortcut(event, { typing, mac }, bindings);
    if (id !== null && runShortcut(id, event.target)) event.preventDefault();
  };
};
