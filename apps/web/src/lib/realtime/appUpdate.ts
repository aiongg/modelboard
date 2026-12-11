/** How often a deferred reload looks for a quiet moment. */
const RETRY_MS = 3000;

export interface AppUpdateOptions {
  /** The build this page is running. */
  readonly loaded: string;
  /** The build the server serves now; rejects while it is unreachable. */
  readonly served: () => Promise<string>;
  /** Reloading now would lose or interrupt something. */
  readonly busy: () => boolean;
  readonly reload: () => void;
}

/** Reloads the page once the server serves a newer build and nothing would be lost. */
export class AppUpdate {
  readonly #options: AppUpdateOptions;
  #stale = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: AppUpdateOptions) {
    this.#options = options;
  }

  async check(): Promise<void> {
    if (!this.#stale) {
      try {
        const served = await this.#options.served();
        this.#stale = served !== '' && served !== this.#options.loaded;
      } catch {
        return;
      }
    }
    if (this.#stale) this.#reloadWhenIdle();
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }

  #reloadWhenIdle(): void {
    clearTimeout(this.#timer);
    if (this.#options.busy()) {
      this.#timer = setTimeout(() => {
        this.#reloadWhenIdle();
      }, RETRY_MS);
    } else {
      this.#options.reload();
    }
  }
}

/** The hashed asset paths a build's index.html names. */
const buildOf = (page: Document): string =>
  Array.from(page.querySelectorAll('script[type="module"][src], link[rel="stylesheet"][href]'))
    .map((element) => element.getAttribute('src') ?? element.getAttribute('href'))
    .join(' ');

/**
 * `AppUpdate` over the real page. Create it at startup, before lazy chunks add their own tags.
 * It checks whenever the page is shown again; call `check` on reconnects too.
 */
export const watchAppUpdate = (hasPendingWork: () => boolean): AppUpdate => {
  const update = new AppUpdate({
    loaded: buildOf(document),
    served: async () => {
      const response = await fetch('/', { cache: 'no-store' });
      if (!response.ok) throw new Error(`index.html: ${response.status}`);
      return buildOf(new DOMParser().parseFromString(await response.text(), 'text/html'));
    },
    busy: () =>
      hasPendingWork() ||
      document.querySelector('[data-unsent], dialog[open]') !== null ||
      // A focused field means typing; a hidden page has nobody to interrupt.
      (document.visibilityState === 'visible' &&
        document.activeElement?.matches('input, textarea, [contenteditable]') === true),
    reload: () => {
      location.reload();
    },
  });
  document.addEventListener('visibilitychange', () => {
    void update.check();
  });
  return update;
};
