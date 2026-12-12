import type { AccountLogin, MachineId, ManagedAccount } from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { InstanceAccounts } from '../core/accountGroups.ts';
import { quotaKey } from '../core/quota.ts';
import { errorMessage } from '../ports/errors.ts';
import type { AccountsGateway } from '../ports/accountsGateway.ts';

const NONE: InstanceAccounts = { accounts: null, loading: false, error: null };

export interface AccountsStoreOptions {
  /** An account on `machine` was added, signed in or signed out. */
  readonly onChanged?: (machine: MachineId | null) => void;
}

/**
 * The Claude accounts of this instance and of every machine, each read from its own instance
 * (an offline one keeps its last answer and holds up none of the others), and their sign-ins.
 * Sign-in codes are only passed on, never kept.
 */
export class AccountsStore {
  readonly answers = new SvelteMap<MachineId | null, InstanceAccounts>();
  /** Accounts (`quotaKey`) with a request running. */
  readonly busy = new SvelteSet<string>();
  /** The last failed request per account (`quotaKey`). */
  readonly errors = new SvelteMap<string, string>();
  readonly #gateway: AccountsGateway;
  readonly #onChanged: (machine: MachineId | null) => void;

  constructor(gateway: AccountsGateway, options: AccountsStoreOptions = {}) {
    this.#gateway = gateway;
    this.#onChanged = options.onChanged ?? (() => undefined);
  }

  /** Asks each instance on its own. */
  load(machines: readonly (MachineId | null)[]): void {
    for (const machine of machines) void this.#load(machine);
  }

  async #load(machine: MachineId | null): Promise<void> {
    const before = this.answers.get(machine) ?? NONE;
    if (before.loading) return;
    this.answers.set(machine, { ...before, loading: true });
    try {
      const accounts = await this.#gateway.list(machine);
      this.answers.set(machine, { accounts, loading: false, error: null });
    } catch (error) {
      this.answers.set(machine, {
        ...(this.answers.get(machine) ?? before),
        loading: false,
        error: errorMessage(error),
      });
    }
  }

  /** Creates the account and starts its sign-in; true when the account was created. */
  async add(machine: MachineId | null, name: string): Promise<boolean> {
    const account = await this.#run(machine, name, () => this.#gateway.add(machine, name));
    if (account === undefined) return false;
    this.#put(machine, account);
    this.#onChanged(machine);
    await this.startLogin(machine, name);
    return true;
  }

  async startLogin(machine: MachineId | null, name: string): Promise<void> {
    const login = await this.#run(machine, name, () => this.#gateway.startLogin(machine, name));
    if (login !== undefined) this.#setLogin(machine, name, login);
  }

  /** True when the account is now signed in. */
  async submitCode(machine: MachineId | null, name: string, code: string): Promise<boolean> {
    const login = await this.#run(machine, name, () =>
      this.#gateway.submitCode(machine, name, code),
    );
    if (login === undefined) return false;
    this.#setLogin(machine, name, login);
    if (login.state !== 'succeeded') return false;
    void this.#load(machine);
    this.#onChanged(machine);
    return true;
  }

  async cancelLogin(machine: MachineId | null, name: string): Promise<void> {
    this.#setLogin(machine, name, null);
    await this.#run(machine, name, () => this.#gateway.cancelLogin(machine, name));
  }

  /** True when the account was signed out. */
  async logout(machine: MachineId | null, name: string): Promise<boolean> {
    const account = await this.#run(machine, name, () => this.#gateway.logout(machine, name));
    if (account === undefined) return false;
    this.#put(machine, account);
    this.#onChanged(machine);
    return true;
  }

  /** Runs one request for an account; undefined when it failed, with the reason in `errors`. */
  async #run<T>(
    machine: MachineId | null,
    name: string,
    request: () => Promise<T>,
  ): Promise<T | undefined> {
    const key = quotaKey(machine, name);
    this.busy.add(key);
    this.errors.delete(key);
    try {
      return await request();
    } catch (error) {
      this.errors.set(key, errorMessage(error));
      return undefined;
    } finally {
      this.busy.delete(key);
    }
  }

  #put(machine: MachineId | null, account: ManagedAccount): void {
    const answer = this.answers.get(machine) ?? NONE;
    const accounts = answer.accounts ?? [];
    const next = accounts.some((a) => a.name === account.name)
      ? accounts.map((a) => (a.name === account.name ? account : a))
      : [...accounts, account];
    this.answers.set(machine, { ...answer, accounts: next });
  }

  #setLogin(machine: MachineId | null, name: string, login: AccountLogin | null): void {
    const account = this.answers.get(machine)?.accounts?.find((a) => a.name === name);
    if (account !== undefined) this.#put(machine, { ...account, login });
  }
}
