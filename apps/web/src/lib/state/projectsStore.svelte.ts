import {
  groupProjects,
  moveTab,
  openTabs,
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
import { byRecent, nextTabIndex } from '../core/tabs.ts';
import { errorMessage } from '../ports/errors.ts';
import type { ProjectGateway } from '../ports/projectGateway.ts';
import type { LoadState } from './boardStore.svelte.ts';

/**
 * Every project the hub holds, on its own computer or a paired machine's, which of them are open
 * as tabs, and which tab is showing. Opening and closing tabs updates local state first; a failed
 * write reloads the list.
 */
export class ProjectsStore {
  readonly all = new SvelteMap<ProjectId, Project>();
  /** The hub's home folder. A machine's is not known here, so its paths show in full. */
  homeDir = $state('');
  loadState = $state<LoadState>({ kind: 'loading' });
  /** The project the route shows; set by the shell page. */
  activeId = $state<ProjectId | null>(null);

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

  readonly tabs = $derived(openTabs(this.all.values()));
  readonly recent = $derived(byRecent(this.all.values()));
  /** Labels are made unique per machine: the machine badge tells the rest apart. */
  readonly #labels = $derived.by(() => {
    const labels = new SvelteMap<MachineId | null, Map<string, string>>();
    for (const machine of new SvelteSet(this.tabs.map((w) => this.computerOf(w.id)))) {
      const paths = this.tabs.filter((w) => this.computerOf(w.id) === machine).map((w) => w.path);
      labels.set(machine, projectTabLabels(paths));
    }
    return labels;
  });

  readonly #gateway: ProjectGateway;
  /** Moves are sent one at a time: each position assumes the moves before it. */
  #moves: Promise<void> = Promise.resolve();

  constructor(gateway: ProjectGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
    try {
      const [meta, projects] = await Promise.all([
        this.#gateway.getMeta(),
        this.#gateway.listProjects(),
      ]);
      this.homeDir = meta.homeDir;
      this.all.clear();
      for (const w of projects) this.all.set(w.id, w);
      this.loadState = { kind: 'ready' };
    } catch (error) {
      this.loadState = { kind: 'failed', message: errorMessage(error) };
    }
  }

  /** The computer whose folder the project is; `null` for the hub's own. */
  computerOf(id: ProjectId): MachineId | null {
    return this.all.get(id)?.machineId ?? null;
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
    return machine === null ? this.homeDir : '';
  }

  /** Tab label: the shortest path tail that tells it apart from the other open tabs on its machine. */
  label(project: Project): string {
    return this.#labels.get(this.computerOf(project.id))?.get(project.path) ?? project.path;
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
    this.all.set(project.id, project);
    return project;
  }

  /**
   * Takes in projects the feed lists that this browser missed: ones it does not know, and
   * closed ones the feed shows open. Known tabs stay as they are, since they hold moves and
   * closes not yet saved.
   */
  applyListed(listed: readonly Project[]): void {
    for (const w of listed) {
      const known = this.all.get(w.id);
      if (known && (known.open || !w.open)) continue;
      this.all.set(w.id, w);
    }
  }

  /** Shows a closed project as the last tab again. */
  reopen(id: ProjectId): void {
    const project = this.all.get(id);
    if (!project || project.open) return;
    this.all.set(id, {
      ...project,
      open: true,
      tabIndex: nextTabIndex(this.tabs),
      lastOpenedAt: nowTimestamp(),
    });
    this.#write(this.#gateway.updateProject(id, { open: true }));
  }

  /** Closes the tab; the project and its board stay. */
  close(id: ProjectId): void {
    const project = this.all.get(id);
    if (!project?.open) return;
    this.all.set(id, { ...project, open: false, tabIndex: null });
    this.#write(this.#gateway.updateProject(id, { open: false }));
  }

  /** Moves an open tab to position `index`. */
  move(id: ProjectId, index: number): void {
    const to = Math.min(Math.max(index, 0), this.tabs.length - 1);
    if (this.tabs.findIndex((w) => w.id === id) === to) return;
    for (const w of moveTab(this.tabs, id, to)) this.all.set(w.id, w);
    this.#moves = this.#moves.then(async () => {
      try {
        await this.#gateway.updateProject(id, { tabIndex: to });
      } catch (error) {
        console.error('Project update failed', error);
        await this.load();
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

  #write(request: Promise<Project>): void {
    request.then(
      (project) => {
        this.all.set(project.id, project);
      },
      (error: unknown) => {
        console.error('Project update failed', error);
        void this.load();
      },
    );
  }
}
