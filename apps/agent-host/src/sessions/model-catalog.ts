import { FALLBACK_MODELS } from '@modelboard/shared';
import type { ModelOption } from '@modelboard/shared';
import type { Logger } from 'pino';

const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

/**
 * The model list, asked of Claude Code once and kept. Until that succeeds, and for a while
 * after it fails, the static fallback list is offered.
 */
export class ModelCatalog {
  readonly #load: () => Promise<ModelOption[]>;
  readonly #logger: Logger;
  readonly #now: () => number;
  #models: ModelOption[] | null = null;
  #loading: Promise<ModelOption[]> | null = null;
  #failedAt: number | null = null;

  constructor(load: () => Promise<ModelOption[]>, logger: Logger, now: () => number = Date.now) {
    this.#load = load;
    this.#logger = logger;
    this.#now = now;
  }

  async list(): Promise<ModelOption[]> {
    if (this.#models) return this.#models;
    if (this.#failedAt !== null && this.#now() - this.#failedAt < RETRY_AFTER_FAILURE_MS) {
      return [...FALLBACK_MODELS];
    }
    this.#loading ??= this.#load()
      .then((models) => {
        if (models.length === 0) throw new Error('Claude Code reported no models');
        this.#models = models;
        this.#failedAt = null;
        return models;
      })
      .catch((err: unknown) => {
        this.#logger.warn({ err }, 'listing models failed; offering the fallback list');
        this.#failedAt = this.#now();
        return [...FALLBACK_MODELS];
      })
      .finally(() => {
        this.#loading = null;
      });
    return this.#loading;
  }
}
