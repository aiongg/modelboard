import {
  DEFAULT_SETTINGS,
  FALLBACK_MODELS,
  type Account,
  type MachineId,
  type ModelOption,
  type Settings,
  type UpdateSettingsPatch,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { definedFields } from '../core/objects.ts';
import { errorMessage } from '../ports/errors.ts';
import type { SettingsGateway } from '../ports/settingsGateway.ts';

/** What agents on one instance can use, and the defaults its new agents get. */
export interface MachineSettings {
  readonly settings: Settings;
  readonly accounts: readonly Account[];
  readonly models: readonly ModelOption[];
}

/** Until a machine answers: no accounts to pick, and the models every instance knows. */
const UNKNOWN_MACHINE: MachineSettings = {
  settings: DEFAULT_SETTINGS,
  accounts: [],
  models: FALLBACK_MODELS,
};

/**
 * Defaults for new agents, plus the accounts and models to choose them from: this instance's,
 * which the settings screen changes, and each machine's, read for that machine's agents.
 */
export class SettingsStore {
  settings = $state<Settings>(DEFAULT_SETTINGS);
  accounts = $state<readonly Account[]>([]);
  models = $state<readonly ModelOption[]>(FALLBACK_MODELS);
  loaded = $state(false);
  /** Last failed load or save, shown next to the settings. */
  error = $state<string | null>(null);

  readonly #machines = new SvelteMap<MachineId, MachineSettings>();
  readonly #gateway: SettingsGateway;

  constructor(gateway: SettingsGateway) {
    this.#gateway = gateway;
  }

  async load(): Promise<void> {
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

  /** Reads a machine's settings, accounts and models; one that can't be reached keeps the last. */
  async loadMachine(machine: MachineId): Promise<void> {
    try {
      const [settings, accounts, models] = await Promise.all([
        this.#gateway.getSettings(machine),
        this.#gateway.listAccounts(machine),
        this.#gateway.listModels(machine),
      ]);
      this.#machines.set(machine, {
        settings,
        accounts,
        models: models.length > 0 ? models : FALLBACK_MODELS,
      });
    } catch (error) {
      console.warn(`Settings of ${machine} failed to load`, error);
    }
  }

  /** The settings that apply to agents on `machine`; `null` is this instance. */
  of(machine: MachineId | null): MachineSettings {
    if (machine === null) return this;
    return this.#machines.get(machine) ?? UNKNOWN_MACHINE;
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
