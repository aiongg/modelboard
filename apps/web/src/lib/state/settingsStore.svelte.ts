import {
  accountLabelOf,
  accountTitle,
  applySettingsPatch,
  DEFAULT_SETTINGS,
  FALLBACK_MODELS,
  findAccount,
  resolveAccountRef,
  type Account,
  type AccountQuota,
  type AccountRef,
  type MachineId,
  type ModelOption,
  type Settings,
  type TranscriptRetention,
  type UpdateSettingsPatch,
} from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { heldMachineSettings } from '../core/machineDefaults.ts';
import { withMissingLogins, type PickerAccount } from '../core/accounts.ts';
import { mergeQuota, quotaKey, type SharedReading } from '../core/quota.ts';
import { errorMessage } from '../ports/errors.ts';
import type { SettingsGateway } from '../ports/settingsGateway.ts';

/** What agents on one instance can use, and the defaults its new agents get. */
export interface MachineSettings {
  readonly settings: Settings;
  readonly accounts: readonly Account[];
  readonly models: readonly ModelOption[];
  /** How long Claude Code keeps chat history there, per account. */
  readonly retention: readonly TranscriptRetention[];
}

/** Accounts under the labels the settings give them. */
const withLabels = (
  accounts: readonly Account[],
  labels: Settings['accountLabels'],
): readonly Account[] =>
  accounts.map((a) => ({ ...a, label: accountLabelOf(labels, a) ?? a.name }));

/** Quota is asked for at most this often per instance. */
const QUOTA_MIN_INTERVAL_MS = 30_000;
/** After the server starts a refresh, ask again this much later for its result. */
const QUOTA_FOLLOW_UP_MS = 15_000;

/** Until a machine answers: no accounts to pick, and the models every instance knows. */
const UNKNOWN_MACHINE: MachineSettings = {
  settings: DEFAULT_SETTINGS,
  accounts: [],
  models: FALLBACK_MODELS,
  retention: [],
};

/**
 * Defaults for new agents, plus the accounts and models to choose them from: this instance's,
 * which the settings screen changes, and each machine's, read for that machine's agents.
 */
export class SettingsStore {
  settings = $state<Settings>(DEFAULT_SETTINGS);
  accounts = $state<readonly Account[]>([]);
  models = $state<readonly ModelOption[]>(FALLBACK_MODELS);
  retention = $state<readonly TranscriptRetention[]>([]);
  loaded = $state(false);
  /** Last failed load or save, shown next to the settings. */
  error = $state<string | null>(null);

  readonly #machines = new SvelteMap<MachineId, MachineSettings>();
  /** Machines whose data the hub holds: their accounts and models, read on them through the hub. */
  readonly #held = new SvelteSet<MachineId>();
  readonly #heldChoices = new SvelteMap<MachineId, Pick<MachineSettings, 'accounts' | 'models'>>();
  /** Each instance's last answer, kept while it is offline: plans don't belong to a machine. */
  readonly #quota = new SvelteMap<MachineId | null, readonly AccountQuota[]>();
  readonly #sharedQuota = $derived(
    mergeQuota([...this.#quota].map(([machine, accounts]) => ({ machine, accounts }))),
  );
  /**
   * Per instance (`''`: this one): when quota was last asked for, and whether a follow-up is
   * waiting. Not reactive: reading them must not make the asking effect rerun.
   */
  readonly #quotaAskedAt: Record<string, number | undefined> = {};
  readonly #quotaFollowUps: Record<string, boolean | undefined> = {};
  readonly #gateway: SettingsGateway;
  /** Saves of this instance's settings that have not been answered yet. */
  #saving = 0;
  /** Saves started so far. */
  #saves = 0;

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

  /**
   * Reads this instance's settings again after the server changed them. Does nothing while a save
   * of ours is out, and drops an answer that a save overtook: that save's answer is newer.
   */
  async reloadSettings(): Promise<void> {
    if (this.#saving > 0) return;
    const before = this.#saves;
    try {
      const settings = await this.#gateway.getSettings();
      if (this.#saving > 0 || this.#saves !== before) return;
      this.settings = settings;
      this.accounts = withLabels(this.accounts, settings.accountLabels);
    } catch (error) {
      console.warn('Settings failed to reload', error);
    }
  }

  /** Reads a machine's settings, accounts and models; one that can't be reached keeps the last. */
  async loadMachine(machine: MachineId): Promise<void> {
    void this.#loadRetention(machine);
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
        retention: this.#machines.get(machine)?.retention ?? [],
      });
    } catch (error) {
      console.warn(`Settings of ${machine} failed to load`, error);
    }
  }

  /** Which machines' data the hub holds; their agents' choices are read with `loadHeld`. */
  setHeld(machines: Iterable<MachineId>): void {
    this.#held.clear();
    for (const machine of machines) this.#held.add(machine);
  }

  /**
   * Reads the accounts and models of a machine whose data the hub holds, on that machine; one
   * that can't be reached keeps the last.
   */
  async loadHeld(machine: MachineId): Promise<void> {
    try {
      const [accounts, models] = await Promise.all([
        this.#gateway.listHeldAccounts(machine),
        this.#gateway.listModels(machine),
      ]);
      this.#heldChoices.set(machine, {
        accounts,
        models: models.length > 0 ? models : FALLBACK_MODELS,
      });
    } catch (error) {
      console.warn(`Accounts and models of ${machine} failed to load`, error);
    }
  }

  /**
   * Reads the accounts agents on `machine` (null: this instance) pick from again, so the active
   * one is current. A failed read keeps the last.
   */
  async refreshAccounts(machine: MachineId | null): Promise<void> {
    if (machine !== null) {
      await (this.#held.has(machine) ? this.loadHeld(machine) : this.loadMachine(machine));
      return;
    }
    try {
      this.accounts = await this.#gateway.listAccounts();
    } catch (error) {
      console.warn('Accounts failed to load', error);
    }
  }

  /**
   * The settings that apply to agents on `machine`; `null` is this instance. A machine whose data
   * the hub holds has the hub's settings with that machine's accounts and models.
   */
  of(machine: MachineId | null): MachineSettings {
    if (machine === null) return this;
    if (this.#held.has(machine)) {
      const { accounts, models } = this.#heldChoices.get(machine) ?? UNKNOWN_MACHINE;
      return {
        settings: heldMachineSettings(this.settings, models, machine),
        accounts,
        models,
        retention: [],
      };
    }
    return this.#machines.get(machine) ?? UNKNOWN_MACHINE;
  }

  /** What the owner calls `account` on `machine`: its login email, else the name. */
  accountTitle(machine: MachineId | null, account: AccountRef): string {
    const found = findAccount(this.of(machine).accounts, account);
    return found === undefined ? account : accountTitle(found);
  }

  /** `accountTitle` for a name whose machine is not known: the first instance that lists it. */
  accountTitleAny(name: string): string {
    for (const accounts of [
      this.accounts,
      ...[...this.#machines.values()].map((m) => m.accounts),
    ]) {
      const found = accounts.find((a) => a.name === name);
      if (found !== undefined) return accountTitle(found);
    }
    return name;
  }

  /**
   * The accounts to pick from for agents on `machine` (`null`: this instance): its own, plus each
   * login that another instance has and it lacks, marked as missing there. One login is one
   * account across machines (account UUID, else email).
   */
  pickerAccounts(machine: MachineId | null, machineName: string): readonly PickerAccount[] {
    const instances = [
      { machine: null, accounts: this.accounts },
      ...[...this.#machines].map(([id, m]) => ({ machine: id, accounts: m.accounts })),
      ...[...this.#heldChoices].map(([id, m]) => ({ machine: id, accounts: m.accounts })),
    ];
    const others = instances.filter((i) => i.machine !== machine);
    return withMissingLogins(
      machine,
      this.of(machine).accounts,
      others,
      machineName,
      (m, name) => this.#quota.get(m)?.find((q) => q.account === name)?.accountUuid ?? null,
    );
  }

  /**
   * The freshest plan usage of `account` on `machine` (`null`: this instance), read on whichever
   * instance has the same account; null until one has.
   */
  quota(machine: MachineId | null, account: AccountRef): SharedReading | null {
    const name = resolveAccountRef(this.of(machine).accounts, account) ?? account;
    return this.#sharedQuota.get(quotaKey(machine, name)) ?? null;
  }

  /** Asks each instance on its own, so an offline or slow one holds up none of the others. */
  loadQuotaFrom(machines: readonly (MachineId | null)[]): void {
    for (const machine of machines) void this.#loadQuota(machine);
  }

  /**
   * Reads plan usage, at most every 30 s per instance. When the server starts a refresh, asks
   * again once it should be done. A failed read keeps the last.
   */
  async #loadQuota(machine: MachineId | null): Promise<void> {
    const key = machine ?? '';
    const now = Date.now();
    if (now - (this.#quotaAskedAt[key] ?? -Infinity) < QUOTA_MIN_INTERVAL_MS) return;
    this.#quotaAskedAt[key] = now;
    try {
      const { quota, refreshing } = await this.#gateway.listQuota(machine);
      this.#quota.set(machine, quota);
      if (refreshing && !this.#quotaFollowUps[key]) {
        this.#quotaFollowUps[key] = true;
        setTimeout(() => {
          this.#quotaFollowUps[key] = false;
          this.#quotaAskedAt[key] = undefined;
          void this.#loadQuota(machine);
        }, QUOTA_FOLLOW_UP_MS);
      }
    } catch {
      // Keeps the last answer.
    }
  }

  /** The warning is optional: when the host cannot answer, none is shown. */
  async #loadRetention(machine: MachineId | null = null): Promise<void> {
    try {
      const retention = await this.#gateway.getTranscriptRetention(machine);
      if (machine === null) {
        this.retention = retention;
        return;
      }
      this.#machines.set(machine, {
        ...(this.#machines.get(machine) ?? UNKNOWN_MACHINE),
        retention,
      });
    } catch {
      // Keeps the last answer.
    }
  }

  /**
   * Changes the settings of `machine` (`null`: this instance). Shows the change at once, account
   * labels included; puts the old values back if the server refuses it.
   */
  async update(patch: UpdateSettingsPatch, machine: MachineId | null = null): Promise<void> {
    const previous = this.#snapshot(machine);
    const settings = applySettingsPatch(previous.settings, patch);
    this.#set(machine, {
      ...previous,
      settings,
      accounts: withLabels(previous.accounts, settings.accountLabels),
    });
    if (machine === null) {
      this.#saving += 1;
      this.#saves += 1;
    }
    try {
      const saved = await this.#gateway.updateSettings(patch, machine);
      const current = this.#snapshot(machine);
      this.#set(machine, {
        ...current,
        settings: saved,
        accounts: withLabels(current.accounts, saved.accountLabels),
      });
      this.error = null;
    } catch (error) {
      this.#set(machine, previous);
      this.error = errorMessage(error);
    } finally {
      if (machine === null) this.#saving -= 1;
    }
  }

  /** A plain copy: this instance's fields are runes, which a spread does not copy. */
  #snapshot(machine: MachineId | null): MachineSettings {
    const { settings, accounts, models, retention } = this.of(machine);
    return { settings, accounts, models, retention };
  }

  #set(machine: MachineId | null, next: MachineSettings): void {
    if (machine !== null) {
      this.#machines.set(machine, next);
      return;
    }
    this.settings = next.settings;
    this.accounts = next.accounts;
  }

  modelName(id: string): string {
    return this.models.find((m) => m.id === id)?.displayName ?? id;
  }
}
