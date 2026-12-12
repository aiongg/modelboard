import Trash from '@lucide/svelte/icons/trash-2';
import X from '@lucide/svelte/icons/x';
import {
  codeWidthColumns,
  type BoardItem,
  type ItemId,
  type ItemKind,
  type MachineId,
} from '@modelboard/shared';
import type { BoardItemContext } from '../boardItems/types.ts';
import type {
  WindowRemoval,
  WorkspaceFilesActions,
  WorkspaceFilesData,
} from '../components/types.ts';
import { isBusy } from '../lib/core/agentStatus.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { CommandsStore } from '../lib/state/commandsStore.svelte.ts';
import type { DiffStore } from '../lib/state/diffStore.svelte.ts';
import type { GithubStore } from '../lib/state/githubStore.svelte.ts';
import type { LayoutStore } from '../lib/state/layoutStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';
import type { ViewportStore } from '../lib/state/viewportStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import { agentChatActions, agentChatData, type quotaSources } from './agentChat.ts';
import type { BoardNavigation, BoardScope } from './boardNavigation.ts';
import { agentUploadActions } from './fileUploads.ts';
import { chatFileLinks } from './fileLinks.ts';
import { agentChipView } from './itemChips.ts';
import { diffWindowView, loadDiffWindow, workspaceFolderName } from './workspaceFiles.ts';

/** What the item views read from the page, each read on use. */
export interface ItemContextScope extends BoardScope {
  /** The instance the workspace lives on (`null`: this one). */
  readonly machine: MachineId | null;
  readonly files: WorkspaceFilesData;
  readonly fileActions: WorkspaceFilesActions;
  readonly diffStore: DiffStore;
  /** The note whose text should take focus when it mounts. */
  readonly autoFocusId: ItemId | null;
}

export interface ItemContextStores {
  readonly agents: AgentsStore;
  readonly settings: SettingsStore;
  readonly commands: CommandsStore;
  readonly uploads: UploadsStore;
  readonly workspaces: WorkspacesStore;
  readonly github: GithubStore;
  readonly layout: LayoutStore;
  readonly camera: ViewportStore;
  readonly quotaFrom: ReturnType<typeof quotaSources>;
}

/** The board-wide data and actions every item view on the workspace's board gets. */
export const boardItemContext = (
  scope: ItemContextScope,
  stores: ItemContextStores,
  nav: BoardNavigation,
): BoardItemContext => {
  const { agents, settings, commands, uploads, workspaces, github, layout, camera, quotaFrom } =
    stores;
  return {
    get compact() {
      return layout.compact;
    },
    get level() {
      return layout.compact ? null : camera.level;
    },
    agentChat: (id) =>
      agentChatData(
        agents,
        settings,
        scope.board,
        commands,
        id,
        scope.workspaceId,
        uploads,
        () => scope.machine,
        quotaFrom.name,
      ),
    agentActions: (id) =>
      agentChatActions(
        agents,
        scope.board,
        commands,
        id,
        scope.workspaceId,
        (itemId) => {
          nav.focusWindow(scope.board.items.get(itemId));
        },
        agentUploadActions(scope.board, agents, uploads, scope.workspaceId, id),
        chatFileLinks(
          scope.board,
          workspaces,
          scope.workspaceId,
          id,
          () => camera.worldCentre,
          nav.showItem,
        ),
        () => {
          settings.loadQuotaFrom(quotaFrom.online());
        },
      ),
    onOpenItem: nav.openItem,
    sourceAgentChip: (id) => agentChipView(scope.board, agents, id),
    onFocusAgent: (id) => {
      nav.focusWindow(nav.agentItem(id));
    },
    get autoFocusId() {
      return scope.autoFocusId;
    },
    onNoteText: (id, text) => {
      scope.board.editNoteText(id, text);
    },
    onNoteColor: (id, color) => {
      scope.board.setNoteColor(id, color);
    },
    onNoteCommit: (id) => {
      scope.board.commitText(id);
    },
    get files() {
      return scope.files;
    },
    get fileActions() {
      return scope.fileActions;
    },
    get workspaceName() {
      return workspaceFolderName(workspaces, scope.workspaceId);
    },
    onFileNavigate: (id, path, line) => {
      scope.board.navigateFile(id, path, line);
    },
    onFileSidebar: (id, sidebar) => {
      scope.board.setFileSidebar(id, sidebar);
    },
    get onFileFitWidth() {
      return layout.compact
        ? (id: ItemId, target: number, viewer: number) => {
            scope.board.fitFileWidth(id, target, viewer);
          }
        : null;
    },
    onFileFitDone: (id) => {
      scope.board.setFileFit(id, false);
    },
    get codeColumns() {
      return codeWidthColumns(settings.settings.codeWidth);
    },
    onFileOpenInNewWindow: (id, path, line) => {
      const created = scope.board.openFileWindow(path, line, {
        beside: id,
        centre: camera.worldCentre,
      });
      if (created) nav.showItem(created);
    },
    onFileOpenDiff: (id, path) => {
      const anchor = scope.board.items.get(id);
      const created = scope.board.openDiffWindow(path, {
        beside: id,
        centre: anchor ? { x: anchor.x, y: anchor.y } : camera.worldCentre,
      });
      if (created) nav.showItem(created);
    },
    onFileSelect: (id, selection) => {
      scope.board.setFileSelection(id, selection);
    },
    diffView: (data) => diffWindowView(scope.diffStore, data),
    onDiffLoad: (data, detail) => {
      loadDiffWindow(scope.diffStore, data, detail);
    },
    onDiffChange: (id, change) => {
      scope.board.setDiffData(id, change);
    },
    onDiffOpenFile: (id, path) => {
      const anchor = scope.board.items.get(id);
      const opened = scope.board.openFile(path, null, {
        beside: id,
        centre: anchor ? { x: anchor.x, y: anchor.y } : camera.worldCentre,
      });
      if (opened !== null) nav.showItem(opened);
    },
    onDelete: (id) => {
      // Large screens: the neighbours take over the slot the window leaves.
      scope.board.deleteItem(id, { fill: !layout.compact });
    },
    github: (repo, items) => github.view(scope.workspaceId, repo, items),
    onGithubRefresh: (repo, items) => {
      void github.refresh(scope.workspaceId, repo, items);
    },
    githubDetail: (repo, number) => github.detail(scope.workspaceId, repo, number),
    onGithubDetailLoad: (repo, number, updatedAt) => {
      void github.loadDetail(scope.workspaceId, repo, number, updatedAt);
    },
    githubDiff: (repo) => github.diffAccess(scope.workspaceId, repo),
    githubSummaries: (repo) => github.summaryAccess(scope.workspaceId, repo),
    onGithubItems: (id, items) => {
      scope.board.setGithubItems(id, items);
    },
    onGithubTitle: (id, title) => {
      scope.board.setGithubTitle(id, title);
    },
  };
};

/** Each kind's window, as assistive technology names it. */
export const ITEM_LABELS: Record<ItemKind, string> = {
  agent: 'Agent window',
  note: 'Note',
  github: 'GitHub window',
  file: 'File window',
  diff: 'Diff window',
};

/** What closing the window does and asks first. */
export function windowRemoval(
  item: BoardItem,
  ctx: Pick<BoardItemContext, 'agentChat' | 'onDelete'>,
): WindowRemoval {
  const run = () => {
    ctx.onDelete(item.id);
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
  const busy = isBusy(ctx.agentChat(item.data.agentId).agent.status);
  const warning = busy ? 'This agent is still working. Closing stops it.' : null;
  return { label: 'Close agent window', icon: X, warning, confirmLabel: 'Stop and close', run };
}
