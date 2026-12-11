import { parseRoute, type Route } from './routes.ts';

/** The browser history this router drives; `window.history` and `location` in the app. */
export interface HistoryHost {
  readonly pathname: () => string;
  push(path: string): void;
  replace(path: string): void;
  /** Calls `listener` on back/forward; returns an unsubscribe function. */
  onPop(listener: () => void): () => void;
}

export const browserHistory: HistoryHost = {
  pathname: () => window.location.pathname,
  push: (path) => {
    window.history.pushState(null, '', path);
  },
  replace: (path) => {
    window.history.replaceState(null, '', path);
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

  readonly #history: HistoryHost;
  readonly #stop: () => void;

  constructor(history: HistoryHost) {
    this.#history = history;
    this.route = parseRoute(history.pathname());
    this.#stop = history.onPop(() => {
      this.route = parseRoute(history.pathname());
    });
  }

  /** Shows `path`; `replace` swaps the current history entry instead of adding one. */
  navigate(path: string, { replace = false }: { replace?: boolean } = {}): void {
    if (path !== this.#history.pathname()) {
      if (replace) this.#history.replace(path);
      else this.#history.push(path);
    }
    this.route = parseRoute(path);
  }

  dispose(): void {
    this.#stop();
  }
}
