import type { WorkspaceId } from '@modelboard/shared';
import { untrack } from 'svelte';
import type { MachineChoice } from '../components/types.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import { workspacePath } from '../lib/routing/routes.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { FoldersStore } from '../lib/state/foldersStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';
import type { BoardCommands } from './boardCommands.ts';
import type { ContinueRequest } from './historyViews.ts';

/**
 * Opening workspaces from a folder: the folder picker, and continuing an earlier conversation
 * in its project folder. Construct it while a component initialises: it runs an effect.
 */
export class FolderPicking {
  readonly #workspaces: WorkspacesStore;
  readonly #machines: MachinesStore;
  readonly #folders: FoldersStore;
  readonly #router: Router;
  open = $state(false);
  /** The computer the folder picker opens on: '' is this instance. */
  machine = $state('');
  readonly machineId = $derived(this.machine === '' ? null : this.machine);
  readonly choices = $derived.by<MachineChoice[]>(() =>
    this.#machines.list.length === 0
      ? []
      : [
          { id: '', name: 'This server', online: true },
          ...this.#machines.list.map((m) => ({ id: m.id, name: m.name, online: m.online })),
        ],
  );
  /** A chat to start once its workspace's board shows: continuing from an earlier conversation. */
  #pendingChat = $state.raw<{
    workspaceId: WorkspaceId;
    text: string;
    files: readonly File[];
  } | null>(null);

  constructor(
    workspaces: WorkspacesStore,
    machines: MachinesStore,
    folders: FoldersStore,
    boards: BoardStores,
    router: Router,
    /** The shown board's commands, while its page is mounted. */
    boardCommands: () => BoardCommands | null,
  ) {
    this.#workspaces = workspaces;
    this.#machines = machines;
    this.#folders = folders;
    this.#router = router;

    $effect(() => {
      const pending = this.#pendingChat;
      const commands = boardCommands();
      if (pending === null || commands === null || workspaces.activeId !== pending.workspaceId) {
        return;
      }
      if (boards.get(pending.workspaceId).loadState.kind !== 'ready') return;
      untrack(() => {
        this.#pendingChat = null;
        commands.newChat(pending.text, pending.files);
      });
    });
  }

  /** Opens the folder picker on the shown workspace's computer. */
  show = (): void => {
    const workspaces = this.#workspaces;
    const shown = workspaces.activeId ? workspaces.machineOf(workspaces.activeId) : null;
    this.machine = shown ?? '';
    this.#folders.reset();
    this.open = true;
  };

  setMachine = (id: string): void => {
    this.machine = id;
  };

  close = (): void => {
    this.open = false;
    this.#folders.reset();
  };

  list = (path?: string): Promise<boolean> => this.#folders.list(path, this.machineId);

  createDir = (name: string): Promise<string | null> =>
    this.#folders.createDir(name, this.machineId);

  openFolder = (path: string): void => {
    void this.#folders.open(path, this.machineId).then((workspace) => {
      if (workspace === null) return;
      this.close();
      this.#router.navigate(workspacePath(workspace.id));
    });
  };

  /** Opens the conversation's project folder and starts a chat there once its board shows. */
  continueChat = async ({ machine, folder, text, file }: ContinueRequest): Promise<void> => {
    const workspace = await this.#workspaces.openPath(folder, machine);
    this.#pendingChat = { workspaceId: workspace.id, text, files: [file] };
    this.#router.navigate(workspacePath(workspace.id));
  };
}
