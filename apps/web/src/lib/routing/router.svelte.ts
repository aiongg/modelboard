import { currentPath, isOverlayRoute, parseRoute, type Route } from './routes.ts';

/** What the router keeps in each history entry. */
interface EntryState {
  /** The path of the in-app page this entry was opened from. */
  readonly from: string | null;
  /** For settings and history: the path of the page they lie over; null for a deep link. */
  readonly under: string | null;
  /** For settings and history: the history entries between this one and `under`. */
  readonly depth: number;
  /** The paths of the in-app entries behind this one, nearest first; `from` leads. */
  readonly trail: readonly string[];
}

/** How many entries back `goTo` can find its target. */
const TRAIL_MAX = 50;

const readState = (state: unknown): EntryState => {
  const { from, under, depth, trail } = (state ?? {}) as Partial<EntryState>;
  const fromPath = typeof from === 'string' ? currentPath(from) : null;
  return {
    from: fromPath,
    under: typeof under === 'string' ? currentPath(under) : null,
    depth: typeof depth === 'number' ? depth : 0,
    trail: Array.isArray(trail)
      ? trail.filter((path): path is string => typeof path === 'string').map(currentPath)
      : fromPath === null
        ? []
        : [fromPath],
  };
};

/** The browser history this router drives; `window.history` and `location` in the app. */
export interface HistoryHost {
  readonly pathname: () => string;
  /** The query string with its `?`, or empty; a host without one has no queries. */
  readonly search?: () => string;
  /** The current entry's state object. */
  readonly state: () => unknown;
  push(path: string, state: EntryState): void;
  replace(path: string, state: EntryState): void;
  back(steps: number): void;
  /** Calls `listener` on back/forward; returns an unsubscribe function. */
  onPop(listener: () => void): () => void;
}

export const browserHistory: HistoryHost = {
  pathname: () => window.location.pathname,
  search: () => window.location.search,
  state: () => window.history.state as unknown,
  push: (path, state) => {
    window.history.pushState(state, '', path);
  },
  replace: (path, state) => {
    window.history.replaceState(state, '', path);
  },
  back: (steps) => {
    window.history.go(-steps);
  },
  onPop: (listener) => {
    window.addEventListener('popstate', listener);
    return () => {
      window.removeEventListener('popstate', listener);
    };
  },
};

/** The current route, kept in step with the address bar. */
export class Router {
  route = $state<Route>({ kind: 'home' });
  /**
   * The query string of the current entry, without the `?`. Routes are paths; a page reads
   * hints that do not change which page shows from here (a task's `card`).
   */
  search = $state('');
  /**
   * The in-app path the current entry was opened from; null for a deep link. When set, going
   * back with the browser returns there.
   */
  from = $state<string | null>(null);
  /** The path of the page settings or history lie over; null elsewhere and for a deep link. */
  under = $state<string | null>(null);
  #depth = 0;
  #trail: readonly string[] = [];

  readonly #history: HistoryHost;
  readonly #stop: () => void;

  constructor(history: HistoryHost) {
    this.#history = history;
    this.#show();
    this.#stop = history.onPop(() => {
      this.#show();
    });
  }

  /** Shows the browser's current entry, moved to its current path if it has an old one. */
  #show(): void {
    const pathname = this.#history.pathname();
    const state = readState(this.#history.state());
    const path = currentPath(pathname);
    if (path !== pathname) this.#history.replace(path, state);
    this.route = parseRoute(path);
    this.search = (this.#history.search?.() ?? '').replace(/^\?/, '');
    this.#restore(state);
  }

  /** Shows `path`; `replace` swaps the current history entry instead of adding one. */
  navigate(path: string, { replace = false }: { replace?: boolean } = {}): void {
    const [pathname = '', query = ''] = path.split('?', 2);
    const current = this.#history.pathname() + (this.#history.search?.() ?? '');
    if (path !== current) {
      const state = this.#entry(parseRoute(pathname), current, replace);
      if (replace) this.#history.replace(path, state);
      else this.#history.push(path, state);
      this.#restore(state);
    }
    this.route = parseRoute(pathname);
    this.search = query;
  }

  /** The browser's back button. */
  back(): void {
    this.#history.back(1);
  }

  /**
   * Shows `path` without adding a history entry: goes back to the nearest entry behind this
   * one that shows it, or puts it in the current entry's place. The arrows that follow the task
   * hierarchy (up to the parent, back to home) use this, so pressing them never grows history.
   */
  goTo(path: string): void {
    const steps = this.#trail.indexOf(path) + 1;
    if (steps > 0) this.#history.back(steps);
    else this.navigate(path, { replace: true });
  }

  /** Leaves settings or history for the page they lie over, or for `fallback` after a deep link. */
  dismiss(fallback: string): void {
    if (this.under !== null) this.#history.back(this.#depth);
    else this.navigate(fallback, { replace: true });
  }

  #entry(target: Route, current: string, replace: boolean): EntryState {
    const from = replace ? this.from : current;
    const trail = replace ? this.#trail : [current, ...this.#trail].slice(0, TRAIL_MAX);
    if (!isOverlayRoute(target)) return { from, under: null, depth: 0, trail };
    const within = isOverlayRoute(this.route);
    return {
      from,
      under: within || replace ? this.under : current,
      depth: replace ? this.#depth : within ? this.#depth + 1 : 1,
      trail,
    };
  }

  #restore({ from, under, depth, trail }: EntryState): void {
    this.from = from;
    this.under = under;
    this.#depth = depth;
    this.#trail = trail;
  }

  dispose(): void {
    this.#stop();
  }
}
