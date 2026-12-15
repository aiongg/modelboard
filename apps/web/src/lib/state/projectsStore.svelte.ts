import {
  groupProjects,
  newProjectId,
  tildify,
  projectTabLabels,
  type MachineId,
  type Project,
  type ProjectColor,
  type ProjectId,
  type ProjectGroup,
  type ProjectKey,
  type ProjectLink,
} from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { byRecent, machineTabs, moveMachineTab, nextTabIndex } from '../core/tabs.ts';
import { errorMessage } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import type { LoadState } from './boardStore.svelte.ts';

/** A machine's last listing, kept so its tabs stay while it is offline. */
export interface MachineProjects {
  readonly homeDir: string;
  readonly projects: readonly Project[];
}

/**
 * Every project of this instance and of the machines it passes requests to, which of them are
 * open as tabs, and which tab is showing. Opening and closing tabs updates local state first; a
 * failed write reloads the owning instance's list.
 */
export class ProjectsStore {
  readonly all = new SvelteMap<ProjectId, Project>();
  /** This instance's home folder. */
  homeDir = $state('');
  /** Load state of this instance's list; machines load on their own and never fail it. */
  loadState = $state<LoadState>({ kind: 'loading' });
  /** The project the route shows; set by the shell page. */
  activeId = $state<ProjectId | null>(null);
  /** The machines whose projects are listed, in the order their tabs follow ours. */
  machines = $state.raw<readonly MachineId[]>([]);
  /**
   * Every machine has been asked for its projects once, so an id not listed by now is
   * unknown rather than on a machine that has not answered yet.
   */
  settled = $state(false);

  /** Manual links, from this instance's settings; set by the app. */
  links = $state.raw<Readonly<Record<string, ProjectLink | undefined>>>({});
  /** Names of the machines, by id, for labels; set by the app. */
  machineNames = $state.raw<Readonly<Record<string, string | undefined>>>({});

  /**
   * Folders that share a git remote, or were combined by hand, are one project. Each member
   * maps to its group; the group's first member shows its name, key and colour, and is this
   * instance's folder when the group has one.
   */
  readonly groups = $derived.by((): ReadonlyMap<ProjectId, ProjectGroup> => {
    const here = new SvelteSet([...this.all.keys()].filter((id) => this.computerOf(id) === null));
    return groupProjects([...this.all.values()], this.links, here);
  });
  /** One project per group, most recently opened first. */
  readonly shown = $derived(
    byRecent(this.all.values()).filter((p) => this.groups.get(p.id)?.primary === p.id),
  );

  /** The machine of each project that is not this instance's. */
  readonly #machineOf = new SvelteMap<ProjectId, MachineId>();
  readonly #homeDirs = new SvelteMap<MachineId, string>();

  readonly tabs = $derived(
    machineTabs(this.all.values(), (id) => this.machineOf(id), this.machines),
  );
  readonly recent = $derived(byRecent(this.all.values()));
  /** Labels are made unique per machine: the machine badge tells the rest apart. */
  readonly #labels = $derived.by(() => {
    const labels = new SvelteMap<MachineId | null, Map<string, string>>();
    for (const machine of new SvelteSet(this.tabs.map((w) => this.machineOf(w.id)))) {
      const paths = this.tabs.filter((w) => this.machineOf(w.id) === machine).map((w) => w.path);
      labels.set(machine, projectTabLabels(paths));
    }
    return labels;
  });

  readonly #gateway: ProjectGateway;
  readonly #cache: KeyedStorage<MachineProjects> | null;
  /** Moves are sent one at a time: each position assumes the moves before it. */
  #moves: Promise<void> = Promise.resolve();

  constructor(gateway: ProjectGateway, cache: KeyedStorage<MachineProjects> | null = null) {
    this.#gateway = gateway;
    this.#cache = cache;
    const cached = cache?.loadAll() ?? [];
    for (const [machine, listing] of cached) this.#show(machine, listing);
    this.machines = cached.map(([machine]) => machine);
  }

  /** Loads this instance's projects. */
  async load(): Promise<void> {
    try {
      const [meta, projects] = await Promise.all([
        this.#gateway.getMeta(),
        this.#gateway.listProjects(),
      ]);
      this.homeDir = meta.homeDir;
      this.#replace(null, projects);
      this.loadState = { kind: 'ready' };
    } catch (error) {
      this.loadState = { kind: 'failed', message: errorMessage(error) };
    }
  }

  /**
   * Shows the projects of exactly these machines: a machine seen for the first time shows
   * what it listed last time until `loadMachine`; one no longer listed disappears.
   */
  setMachines(machines: readonly MachineId[]): void {
    for (const machine of this.machines) {
      if (machines.includes(machine)) continue;
      this.#replace(machine, []);
      this.#homeDirs.delete(machine);
      this.#cache?.remove(machine);
    }
    this.machines = machines;
  }

  /** Called once every machine listed at startup has answered or failed. */
  machinesSettled(): void {
    this.settled = true;
  }

  /** Loads a machine's projects. A machine that can't be reached keeps the ones shown. */
  async loadMachine(machine: MachineId): Promise<void> {
    try {
      const [meta, projects] = await Promise.all([
        this.#gateway.getMeta(machine),
        this.#gateway.listProjects(machine),
      ]);
      if (!this.machines.includes(machine)) return;
      this.#show(machine, { homeDir: meta.homeDir, projects });
      this.#cache?.save(machine, { homeDir: meta.homeDir, projects });
    } catch (error) {
      console.warn(`Projects of ${machine} failed to load`, error);
    }
  }

  /** The instance that answers for the project; `null` for this one. */
  machineOf(id: ProjectId): MachineId | null {
    return this.#machineOf.get(id) ?? null;
  }

  /**
   * The computer whose folder the project is; `null` for this one. A machine whose data this
   * instance holds is answered for here, so its projects' `machineOf` is `null` and this is the
   * machine.
   */
  computerOf(id: ProjectId): MachineId | null {
    return this.all.get(id)?.machineId ?? this.machineOf(id);
  }

  /** The project that stands for `id`'s group: whose key, colour and name it shows. */
  primaryOf(id: ProjectId): ProjectId {
    return this.groups.get(id)?.primary ?? id;
  }

  /** The project to show for `id`: its group's primary. */
  displayOf(id: ProjectId): Project | undefined {
    return this.all.get(this.primaryOf(id));
  }

  /**
   * The key in task keys of `id`'s tasks: its numbering project's when it has one, else its
   * group primary's.
   */
  taskKeyOf(id: ProjectId): string | undefined {
    const own = this.all.get(id);
    return own?.numberingProjectId ? own.taskKey : this.displayOf(id)?.taskKey;
  }

  /** Every project of `id`'s group, the primary first. */
  membersOf(id: ProjectId): readonly ProjectId[] {
    return this.groups.get(id)?.members ?? [id];
  }

  /** The name of a machine for a small label; null for this instance. */
  machineLabel(machine: MachineId | null): string | null {
    return machine === null ? null : (this.machineNames[machine] ?? machine);
  }

  /**
   * The folder a new chat in `id`'s group starts in: this instance's, else the most recently
   * opened.
   */
  folderFor(id: ProjectId): ProjectId {
    const members = this.membersOf(id)
      .map((m) => this.all.get(m))
      .filter((p): p is Project => p !== undefined);
    const here = members.find((p) => this.computerOf(p.id) === null);
    if (here) return here.id;
    const latest = [...members].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0];
    return latest?.id ?? id;
  }

  homeDirOf(machine: MachineId | null): string {
    return machine === null ? this.homeDir : (this.#homeDirs.get(machine) ?? '');
  }

  /** Tab label: the shortest path tail that tells it apart from the other open tabs on its machine. */
  label(project: Project): string {
    return this.#labels.get(this.machineOf(project.id))?.get(project.path) ?? project.path;
  }

  /** `~/…` form of a path on `machine`. */
  displayPath(path: string, machine: MachineId | null = null): string {
    const home = this.homeDirOf(machine);
    return home ? tildify(path, home) : path;
  }

  /** `~/…` form of the project's folder, on its own machine. */
  pathOf(project: Project): string {
    return this.displayPath(project.path, this.computerOf(project.id));
  }

  /**
   * Opens (or reopens) the folder on `machine` as a tab. Resolves to the project, whose id
   * may be known.
   */
  async openPath(path: string, machine: MachineId | null = null): Promise<Project> {
    const project = await this.#gateway.openProject({ id: newProjectId(), path }, machine);
    if (machine === null) this.#machineOf.delete(project.id);
    else this.#machineOf.set(project.id, machine);
    this.all.set(project.id, project);
    return project;
  }

  /**
   * Takes in projects an instance's feed lists that this browser missed: ones it does not
   * know, and closed ones the feed shows open. Known tabs stay as they are, since they hold
   * moves and closes not yet saved; a feed from an older release lists none.
   */
  applyListed(machine: MachineId | null, listed: readonly Project[]): void {
    if (machine !== null && !this.machines.includes(machine)) return;
    for (const w of listed) {
      const known = this.all.get(w.id);
      if (known && (known.open || !w.open)) continue;
      if (machine === null) this.#machineOf.delete(w.id);
      else this.#machineOf.set(w.id, machine);
      this.all.set(w.id, w);
    }
  }

  /** Shows a closed project as the last tab of its machine again. */
  reopen(id: ProjectId): void {
    const project = this.all.get(id);
    if (!project || project.open) return;
    const machine = this.machineOf(id);
    this.all.set(id, {
      ...project,
      open: true,
      tabIndex: nextTabIndex(this.tabs.filter((w) => this.machineOf(w.id) === machine)),
      lastOpenedAt: nowTimestamp(),
    });
    this.#write(id, this.#gateway.updateProject(id, { open: true }));
  }

  /** Closes the tab; the project and its board stay. */
  close(id: ProjectId): void {
    const project = this.all.get(id);
    if (!project?.open) return;
    this.all.set(id, { ...project, open: false, tabIndex: null });
    this.#write(id, this.#gateway.updateProject(id, { open: false }));
  }

  /** Moves an open tab to position `index`, within the tabs of its machine. */
  move(id: ProjectId, index: number): void {
    if (this.tabs.findIndex((w) => w.id === id) === index) return;
    const { moved, groupIndex } = moveMachineTab(this.tabs, id, index, (w) => this.machineOf(w));
    for (const w of moved) this.all.set(w.id, w);
    this.#moves = this.#moves.then(async () => {
      try {
        await this.#gateway.updateProject(id, { tabIndex: groupIndex });
      } catch (error) {
        console.error('Project update failed', error);
        await this.#reload(id);
      }
    });
  }

  /**
   * Changes a project's key or colour. Waits for the server, so a taken key rejects here
   * instead of showing and then reverting.
   */
  async edit(id: ProjectId, patch: { key?: ProjectKey; color?: ProjectColor }): Promise<void> {
    const project = await this.#gateway.updateProject(id, patch);
    this.all.set(project.id, project);
  }

  #write(id: ProjectId, request: Promise<Project>): void {
    request.then(
      (project) => {
        this.all.set(project.id, project);
      },
      (error: unknown) => {
        console.error('Project update failed', error);
        void this.#reload(id);
      },
    );
  }

  /** Reloads the list of the instance the project lives on. */
  #reload(id: ProjectId): Promise<void> {
    const machine = this.machineOf(id);
    return machine === null ? this.load() : this.loadMachine(machine);
  }

  #show(machine: MachineId, listing: MachineProjects): void {
    this.#homeDirs.set(machine, listing.homeDir);
    this.#replace(machine, listing.projects);
  }

  /** Replaces the projects of one instance. */
  #replace(machine: MachineId | null, projects: readonly Project[]): void {
    for (const id of [...this.all.keys()]) {
      if (this.machineOf(id) !== machine) continue;
      this.all.delete(id);
      this.#machineOf.delete(id);
    }
    for (const w of projects) {
      this.all.set(w.id, w);
      if (machine === null) this.#machineOf.delete(w.id);
      else this.#machineOf.set(w.id, machine);
    }
  }
}
