import {
  newWorkspaceId,
  tildify,
  workspaceTabLabels,
  type ListDirsResponse,
  type MachineId,
  type Workspace,
  type WorkspaceId,
} from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { byRecent, machineTabs, moveMachineTab, nextTabIndex } from '../core/tabs.ts';
import { errorMessage } from '../ports/errors.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import type { LoadState } from './boardStore.svelte.ts';

/** A machine's last listing, kept so its tabs stay while it is offline. */
export interface MachineWorkspaces {
  readonly homeDir: string;
  readonly workspaces: readonly Workspace[];
}

/**
 * Every workspace of this instance and of the machines it passes requests to, which of them are
 * open as tabs, and which tab is showing. Opening and closing tabs updates local state first; a
 * failed write reloads the owning instance's list.
 */
export class WorkspacesStore {
  readonly all = new SvelteMap<WorkspaceId, Workspace>();
  /** This instance's home folder. */
  homeDir = $state('');
  /** Load state of this instance's list; machines load on their own and never fail it. */
  loadState = $state<LoadState>({ kind: 'loading' });
  /** The workspace the route shows; set by the shell page. */
  activeId = $state<WorkspaceId | null>(null);
  /** The machines whose workspaces are listed, in the order their tabs follow ours. */
  machines = $state.raw<readonly MachineId[]>([]);
  /**
   * Every machine has been asked for its workspaces once, so an id not listed by now is
   * unknown rather than on a machine that has not answered yet.
   */
  settled = $state(false);

  /** The machine of each workspace that is not this instance's. */
  readonly #machineOf = new SvelteMap<WorkspaceId, MachineId>();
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
      labels.set(machine, workspaceTabLabels(paths));
    }
    return labels;
  });

  readonly #gateway: WorkspaceGateway;
  readonly #cache: KeyedStorage<MachineWorkspaces> | null;
  /** Moves are sent one at a time: each position assumes the moves before it. */
  #moves: Promise<void> = Promise.resolve();

  constructor(gateway: WorkspaceGateway, cache: KeyedStorage<MachineWorkspaces> | null = null) {
    this.#gateway = gateway;
    this.#cache = cache;
    const cached = cache?.loadAll() ?? [];
    for (const [machine, listing] of cached) this.#show(machine, listing);
    this.machines = cached.map(([machine]) => machine);
  }

  /** Loads this instance's workspaces. */
  async load(): Promise<void> {
    try {
      const [meta, workspaces] = await Promise.all([
        this.#gateway.getMeta(),
        this.#gateway.listWorkspaces(),
      ]);
      this.homeDir = meta.homeDir;
      this.#replace(null, workspaces);
      this.loadState = { kind: 'ready' };
    } catch (error) {
      this.loadState = { kind: 'failed', message: errorMessage(error) };
    }
  }

  /**
   * Shows the workspaces of exactly these machines: a machine seen for the first time shows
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

  /** Loads a machine's workspaces. A machine that can't be reached keeps the ones shown. */
  async loadMachine(machine: MachineId): Promise<void> {
    try {
      const [meta, workspaces] = await Promise.all([
        this.#gateway.getMeta(machine),
        this.#gateway.listWorkspaces(machine),
      ]);
      if (!this.machines.includes(machine)) return;
      this.#show(machine, { homeDir: meta.homeDir, workspaces });
      this.#cache?.save(machine, { homeDir: meta.homeDir, workspaces });
    } catch (error) {
      console.warn(`Workspaces of ${machine} failed to load`, error);
    }
  }

  /** The machine the workspace lives on; `null` for this instance. */
  machineOf(id: WorkspaceId): MachineId | null {
    return this.#machineOf.get(id) ?? null;
  }

  homeDirOf(machine: MachineId | null): string {
    return machine === null ? this.homeDir : (this.#homeDirs.get(machine) ?? '');
  }

  /** Tab label: the shortest path tail that tells it apart from the other open tabs on its machine. */
  label(workspace: Workspace): string {
    return this.#labels.get(this.machineOf(workspace.id))?.get(workspace.path) ?? workspace.path;
  }

  /** `~/…` form of a path on `machine`. */
  displayPath(path: string, machine: MachineId | null = null): string {
    const home = this.homeDirOf(machine);
    return home ? tildify(path, home) : path;
  }

  /** `~/…` form of the workspace's folder, on its own machine. */
  pathOf(workspace: Workspace): string {
    return this.displayPath(workspace.path, this.machineOf(workspace.id));
  }

  /**
   * Opens (or reopens) the folder on `machine` as a tab. Resolves to the workspace, whose id
   * may be known.
   */
  async openPath(path: string, machine: MachineId | null = null): Promise<Workspace> {
    const workspace = await this.#gateway.openWorkspace({ id: newWorkspaceId(), path }, machine);
    if (machine === null) this.#machineOf.delete(workspace.id);
    else this.#machineOf.set(workspace.id, machine);
    this.all.set(workspace.id, workspace);
    return workspace;
  }

  /**
   * Takes in workspaces an instance's feed lists that this browser missed: ones it does not
   * know, and closed ones the feed shows open. Known tabs stay as they are, since they hold
   * moves and closes not yet saved; a feed from an older release lists none.
   */
  applyListed(machine: MachineId | null, listed: readonly Workspace[]): void {
    if (machine !== null && !this.machines.includes(machine)) return;
    for (const w of listed) {
      const known = this.all.get(w.id);
      if (known && (known.open || !w.open)) continue;
      if (machine === null) this.#machineOf.delete(w.id);
      else this.#machineOf.set(w.id, machine);
      this.all.set(w.id, w);
    }
  }

  /** Shows a closed workspace as the last tab of its machine again. */
  reopen(id: WorkspaceId): void {
    const workspace = this.all.get(id);
    if (!workspace || workspace.open) return;
    const machine = this.machineOf(id);
    this.all.set(id, {
      ...workspace,
      open: true,
      tabIndex: nextTabIndex(this.tabs.filter((w) => this.machineOf(w.id) === machine)),
      lastOpenedAt: nowTimestamp(),
    });
    this.#write(id, this.#gateway.updateWorkspace(id, { open: true }));
  }

  /** Closes the tab; the workspace and its board stay. */
  close(id: WorkspaceId): void {
    const workspace = this.all.get(id);
    if (!workspace?.open) return;
    this.all.set(id, { ...workspace, open: false, tabIndex: null });
    this.#write(id, this.#gateway.updateWorkspace(id, { open: false }));
  }

  /** Moves an open tab to position `index`, within the tabs of its machine. */
  move(id: WorkspaceId, index: number): void {
    if (this.tabs.findIndex((w) => w.id === id) === index) return;
    const { moved, groupIndex } = moveMachineTab(this.tabs, id, index, (w) => this.machineOf(w));
    for (const w of moved) this.all.set(w.id, w);
    this.#moves = this.#moves.then(async () => {
      try {
        await this.#gateway.updateWorkspace(id, { tabIndex: groupIndex });
      } catch (error) {
        console.error('Workspace update failed', error);
        await this.#reload(id);
      }
    });
  }

  listDirs(path?: string, machine: MachineId | null = null): Promise<ListDirsResponse> {
    return this.#gateway.listDirs(path, machine);
  }

  createDir(parent: string, name: string, machine: MachineId | null = null): Promise<string> {
    return this.#gateway.createDir(parent, name, machine);
  }

  #write(id: WorkspaceId, request: Promise<Workspace>): void {
    request.then(
      (workspace) => {
        this.all.set(workspace.id, workspace);
      },
      (error: unknown) => {
        console.error('Workspace update failed', error);
        void this.#reload(id);
      },
    );
  }

  /** Reloads the list of the instance the workspace lives on. */
  #reload(id: WorkspaceId): Promise<void> {
    const machine = this.machineOf(id);
    return machine === null ? this.load() : this.loadMachine(machine);
  }

  #show(machine: MachineId, listing: MachineWorkspaces): void {
    this.#homeDirs.set(machine, listing.homeDir);
    this.#replace(machine, listing.workspaces);
  }

  /** Replaces the workspaces of one instance. */
  #replace(machine: MachineId | null, workspaces: readonly Workspace[]): void {
    for (const id of [...this.all.keys()]) {
      if (this.machineOf(id) !== machine) continue;
      this.all.delete(id);
      this.#machineOf.delete(id);
    }
    for (const w of workspaces) {
      this.all.set(w.id, w);
      if (machine !== null) this.#machineOf.set(w.id, machine);
    }
  }
}
