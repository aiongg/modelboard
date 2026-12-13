import type { ProjectId } from '@modelboard/shared';
import { untrack } from 'svelte';
import type { MachineChoice } from '../components/types.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import { projectPath } from '../lib/routing/routes.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { FoldersStore } from '../lib/state/foldersStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { BoardCommands } from './boardCommands.ts';
import type { ContinueRequest } from './historyViews.ts';

/**
 * Opening projects from a folder: the folder picker, and continuing an earlier conversation
 * in its project folder. Construct it while a component initialises: it runs an effect.
 */
export class FolderPicking {
  readonly #projects: ProjectsStore;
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
  /** A chat to start once its project's board shows: continuing from an earlier conversation. */
  #pendingChat = $state.raw<{
    projectId: ProjectId;
    text: string;
    files: readonly File[];
  } | null>(null);

  constructor(
    projects: ProjectsStore,
    machines: MachinesStore,
    folders: FoldersStore,
    boards: BoardStores,
    router: Router,
    /** The shown board's commands, while its page is mounted. */
    boardCommands: () => BoardCommands | null,
  ) {
    this.#projects = projects;
    this.#machines = machines;
    this.#folders = folders;
    this.#router = router;

    $effect(() => {
      const pending = this.#pendingChat;
      const commands = boardCommands();
      if (pending === null || commands === null || projects.activeId !== pending.projectId) {
        return;
      }
      if (boards.get(pending.projectId).loadState.kind !== 'ready') return;
      untrack(() => {
        this.#pendingChat = null;
        commands.newChat(pending.text, pending.files);
      });
    });
  }

  /** Opens the folder picker on the shown project's computer. */
  show = (): void => {
    const projects = this.#projects;
    const shown = projects.activeId ? projects.machineOf(projects.activeId) : null;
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
    void this.#folders.open(path, this.machineId).then((project) => {
      if (project === null) return;
      this.close();
      this.#router.navigate(projectPath(project.id));
    });
  };

  /** Opens the conversation's project folder and starts a chat there once its board shows. */
  continueChat = async ({ machine, folder, text, file }: ContinueRequest): Promise<void> => {
    const project = await this.#projects.openPath(folder, machine);
    this.#pendingChat = { projectId: project.id, text, files: [file] };
    this.#router.navigate(projectPath(project.id));
  };
}
