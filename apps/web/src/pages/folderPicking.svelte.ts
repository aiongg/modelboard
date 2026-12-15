import type { ProjectId } from '@modelboard/shared';
import { untrack } from 'svelte';
import type { MachineChoice } from '../components/types.ts';
import type { BoardStores } from '../lib/state/boardStore.svelte.ts';
import type { FoldersStore } from '../lib/state/foldersStore.svelte.ts';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';
import type { ContinueRequest } from './historyViews.ts';

/**
 * Opening projects from a folder: the folder picker, and continuing an earlier conversation
 * in its project folder. Construct it while a component initialises: it runs an effect.
 */
export class FolderPicking {
  readonly #projects: ProjectsStore;
  readonly #machines: MachinesStore;
  readonly #folders: FoldersStore;
  readonly #boards: BoardStores;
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
  /** A chat to start once its project's board shows: a newly opened folder, or continuing from an earlier conversation. */
  #pendingChat = $state.raw<{
    projectId: ProjectId;
    text: string;
    files: readonly File[];
  } | null>(null);

  /** Wants the project of the next folder opened, instead of a chat in it. */
  #onOpened: ((id: ProjectId) => void) | null = null;

  constructor(
    projects: ProjectsStore,
    machines: MachinesStore,
    folders: FoldersStore,
    boards: BoardStores,
    /** Starts a chat in the project with `text` as its draft and `files` attached. */
    startChat: (projectId: ProjectId, text: string, files: readonly File[]) => void,
  ) {
    this.#projects = projects;
    this.#machines = machines;
    this.#folders = folders;
    this.#boards = boards;

    $effect(() => {
      const pending = this.#pendingChat;
      if (pending === null) return;
      if (boards.get(pending.projectId).loadState.kind !== 'ready') return;
      untrack(() => {
        this.#pendingChat = null;
        startChat(pending.projectId, pending.text, pending.files);
      });
    });
  }

  /** Opens the folder picker on the shown project's computer. */
  show = (): void => {
    const projects = this.#projects;
    const shown = projects.activeId ? projects.computerOf(projects.activeId) : null;
    this.machine = shown ?? '';
    this.#folders.reset();
    this.open = true;
  };

  /** Opens the folder picker; the folder opened becomes a project that `onOpened` receives. */
  pickFor = (onOpened: (id: ProjectId) => void): void => {
    this.show();
    this.#onOpened = onOpened;
  };

  setMachine = (id: string): void => {
    this.machine = id;
  };

  close = (): void => {
    this.#onOpened = null;
    this.open = false;
    this.#folders.reset();
  };

  list = (path?: string): Promise<boolean> => this.#folders.list(path, this.machineId);

  createDir = (name: string): Promise<string | null> =>
    this.#folders.createDir(name, this.machineId);

  openFolder = (path: string): void => {
    void this.#folders.open(path, this.machineId).then((project) => {
      if (project === null) return;
      const onOpened = this.#onOpened;
      this.close();
      this.#boards.get(project.id).ensureLoaded();
      if (onOpened) {
        onOpened(project.id);
        return;
      }
      this.#pendingChat = { projectId: project.id, text: '', files: [] };
    });
  };

  /** Opens the conversation's project folder and starts a chat there once its board loads. */
  continueChat = async ({ machine, folder, text, file }: ContinueRequest): Promise<void> => {
    const project = await this.#projects.openPath(folder, machine);
    this.#boards.get(project.id).ensureLoaded();
    this.#pendingChat = { projectId: project.id, text, files: [file] };
  };
}
