import {
  DEFAULT_SETTINGS,
  FALLBACK_MODELS,
  type Account,
  type ModelOption,
  type Settings,
  type TranscriptRetention,
  type UpdateSettingsPatch,
} from '@modelboard/shared';
import { definedFields } from '../core/objects.ts';
import { errorMessage } from '../ports/errors.ts';
import type { SettingsGateway } from '../ports/settingsGateway.ts';

/** Defaults for new agents, plus the accounts and models to choose them from. */
export class SettingsStore {
  settings = $state<Settings>(DEFAULT_SETTINGS);
  accounts = $state<readonly Account[]>([]);
  models = $state<readonly ModelOption[]>(FALLBACK_MODELS);
  retention = $state<readonly TranscriptRetention[]>([]);
  loaded = $state(false);
  /** Last failed load or save, shown next to the settings. */
  error = $state<string | null>(null);

  readonly #gateway: SettingsGateway;

  constructor(gateway: SettingsGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
    void this.#loadRetention();
    try {
      const [settings, accounts, models] = await Promise.all([
        this.#gateway.getSettings(),
        this.#gateway.listAccounts(),
        this.#gateway.listModels(),
      ]);
      this.settings = settings;
      this.accounts = accounts;
      if (models.length > 0) this.models = models;
      this.loaded = true;
      this.error = null;
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  /** The warning is optional: when the host cannot answer, none is shown. */
  async #loadRetention(): Promise<void> {
    try {
      this.retention = await this.#gateway.getTranscriptRetention();
    } catch {
      // Keeps the last answer.
    }
  }

  /** Shows the change at once; puts the old value back if the server refuses it. */
  async update(patch: UpdateSettingsPatch): Promise<void> {
    const previous = this.settings;
    this.settings = { ...previous, ...definedFields(patch) };
    try {
      this.settings = await this.#gateway.updateSettings(patch);
      this.error = null;
    } catch (error) {
      this.settings = previous;
      this.error = errorMessage(error);
    }
  }

  modelName(id: string): string {
    return this.models.find((m) => m.id === id)?.displayName ?? id;
  }
}
