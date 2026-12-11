import { parseRoute, type Route } from './routes.ts';

/** What the router keeps in each history entry. */
interface EntryState {
  /** The path of the in-app page this entry was opened from. */
  readonly from: string | null;
}

const readState = (state: unknown): EntryState => {
  const from = (state as Partial<EntryState> | null)?.from;
  return { from: typeof from === 'string' ? from : null };
};

/** The browser history this router drives; `window.history` and `location` in the app. */
export interface HistoryHost {
  readonly pathname: () => string;
  /** The current entry's state object. */
  readonly state: () => unknown;
  push(path: string, state: EntryState): void;
  replace(path: string, state: EntryState): void;
  back(): void;
  /** Calls `listener` on back/forward; returns an unsubscribe function. */
  onPop(listener: () => void): () => void;
}

export const browserHistory: HistoryHost = {
  pathname: () => window.location.pathname,
  state: () => window.history.state as unknown,
  push: (path, state) => {
    window.history.pushState(state, '', path);
  },
  replace: (path, state) => {
    window.history.replaceState(state, '', path);
  },
  back: () => {
    window.history.back();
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
   * The in-app path the current entry was opened from; null for a deep link. When set, going
   * back with the browser returns there.
   */
  from = $state<string | null>(null);

  readonly #history: HistoryHost;
  readonly #stop: () => void;

  constructor(history: HistoryHost) {
    this.#history = history;
    this.route = parseRoute(history.pathname());
    this.from = readState(history.state()).from;
    this.#stop = history.onPop(() => {
      this.route = parseRoute(history.pathname());
      this.from = readState(history.state()).from;
    });
  }

  /** Shows `path`; `replace` swaps the current history entry instead of adding one. */
  navigate(path: string, { replace = false }: { replace?: boolean } = {}): void {
    const current = this.#history.pathname();
    if (path !== current) {
      const state: EntryState = { from: replace ? this.from : current };
      if (replace) this.#history.replace(path, state);
      else this.#history.push(path, state);
      this.from = state.from;
    }
    this.route = parseRoute(path);
  }

  /** The browser's back button. */
  back(): void {
    this.#history.back();
  }

  dispose(): void {
    this.#stop();
  }
}
