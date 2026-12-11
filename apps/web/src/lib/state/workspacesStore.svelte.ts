import {
  moveTab,
  newWorkspaceId,
  tildify,
  workspaceTabLabels,
  type ListDirsResponse,
  type Workspace,
  type WorkspaceId,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { byRecent, nextTabIndex, openTabs } from '../core/tabs.ts';
import { errorMessage } from '../ports/errors.ts';
import type { WorkspaceGateway } from '../ports/workspaceGateway.ts';
import type { LoadState } from './boardStore.svelte.ts';

/**
 * Every workspace, which of them are open as tabs, and which tab is showing. Opening and
 * closing tabs updates local state first; a failed write reloads the list from the server.
 */
export class WorkspacesStore {
  readonly all = new SvelteMap<WorkspaceId, Workspace>();
  homeDir = $state('');
  loadState = $state<LoadState>({ kind: 'loading' });
  /** The workspace the route shows; set by the shell page. */
  activeId = $state<WorkspaceId | null>(null);

  readonly tabs = $derived(openTabs(this.all.values()));
  readonly recent = $derived(byRecent(this.all.values()));
  readonly #labels = $derived(workspaceTabLabels(this.tabs.map((w) => w.path)));

  readonly #gateway: WorkspaceGateway;
  /** Moves are sent one at a time: each position assumes the moves before it. */
  #moves: Promise<void> = Promise.resolve();

  constructor(gateway: WorkspaceGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
    try {
      const [meta, workspaces] = await Promise.all([
        this.#gateway.getMeta(),
        this.#gateway.listWorkspaces(),
      ]);
      this.homeDir = meta.homeDir;
      this.#replaceAll(workspaces);
      this.loadState = { kind: 'ready' };
    } catch (error) {
      this.loadState = { kind: 'failed', message: errorMessage(error) };
    }
  }

  /** Tab label: the shortest path tail that tells it apart from the other open tabs. */
  label(workspace: Workspace): string {
    return this.#labels.get(workspace.path) ?? workspace.path;
  }

  /** `~/…` form of a path. */
  displayPath(path: string): string {
    return this.homeDir ? tildify(path, this.homeDir) : path;
  }

  /** Opens (or reopens) the folder as a tab. Resolves to the workspace, whose id may be known. */
  async openPath(path: string): Promise<Workspace> {
    const workspace = await this.#gateway.openWorkspace({ id: newWorkspaceId(), path });
    this.all.set(workspace.id, workspace);
    return workspace;
  }

  /** Shows a closed workspace as the last tab again. */
  reopen(id: WorkspaceId): void {
    const workspace = this.all.get(id);
    if (!workspace || workspace.open) return;
    this.all.set(id, {
      ...workspace,
      open: true,
      tabIndex: nextTabIndex(this.tabs),
      lastOpenedAt: nowTimestamp(),
    });
    this.#write(this.#gateway.updateWorkspace(id, { open: true }));
  }

  /** Closes the tab; the workspace and its board stay. */
  close(id: WorkspaceId): void {
    const workspace = this.all.get(id);
    if (!workspace?.open) return;
    this.all.set(id, { ...workspace, open: false, tabIndex: null });
    this.#write(this.#gateway.updateWorkspace(id, { open: false }));
  }

  /** Moves an open tab to position `index`. */
  move(id: WorkspaceId, index: number): void {
    if (this.tabs.findIndex((w) => w.id === id) === index) return;
    for (const w of moveTab(this.all.values(), id, index)) this.all.set(w.id, w);
    this.#moves = this.#moves.then(async () => {
      try {
        await this.#gateway.updateWorkspace(id, { tabIndex: index });
      } catch (error) {
        console.error('Workspace update failed', error);
        await this.load();
      }
    });
  }

  listDirs(path?: string): Promise<ListDirsResponse> {
    return this.#gateway.listDirs(path);
  }

  createDir(parent: string, name: string): Promise<string> {
    return this.#gateway.createDir(parent, name);
  }

  #write(request: Promise<Workspace>): void {
    request.then(
      (workspace) => {
        this.all.set(workspace.id, workspace);
      },
      (error: unknown) => {
        console.error('Workspace update failed', error);
        void this.load();
      },
    );
  }

  #replaceAll(workspaces: readonly Workspace[]): void {
    this.all.clear();
    for (const w of workspaces) this.all.set(w.id, w);
  }
}
