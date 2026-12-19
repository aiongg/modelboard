import { accountLabelOf, resolveAccountRef } from '@modelboard/shared';
import type { AccountLogin, MachineId, ManagedAccount, Settings } from '@modelboard/shared';
import { sameLoginAs } from './accounts.ts';

/** What one instance last answered for its accounts. */
export interface InstanceAccounts {
  /** Null until it has answered once; kept while it is offline or failing. */
  readonly accounts: readonly ManagedAccount[] | null;
  readonly loading: boolean;
  /** Why the last listing failed. */
  readonly error: string | null;
}

export interface AccountRow {
  readonly name: string;
  /** The label the user set, else the name. */
  readonly title: string;
  readonly label: string | null;
  readonly email: string | null;
  readonly plan: string | null;
  readonly signedIn: boolean | null;
  /** New chats on that instance use it. */
  readonly isDefault: boolean;
  readonly login: AccountLogin | null;
  /** The instance's other accounts signed in to the same login. */
  readonly sameLoginAs: readonly string[];
}

export interface AccountGroup {
  /** `null`: this instance. */
  readonly machine: MachineId | null;
  readonly machineName: string;
  readonly online: boolean;
  /** Null until the instance has answered. */
  readonly rows: readonly AccountRow[] | null;
  readonly loading: boolean;
  readonly error: string | null;
  /** The default account names one that the instance does not list. */
  readonly missingDefault: string | null;
  /** The default is whichever account `claude-account` reports as active. */
  readonly followsActive: boolean;
  /**
   * Its default account and labels can be set. A machine whose data the hub holds has no
   * settings of its own: its new chats follow its active account.
   */
  readonly ownSettings: boolean;
  /** A machine the hub holds, whose new chats use the account the host picked for it. */
  readonly automaticDefault: boolean;
}

export interface AccountGroupsInput {
  /** This instance first, then each machine, in the order to show. */
  readonly instances: readonly {
    readonly machine: MachineId | null;
    readonly name: string;
    readonly online: boolean;
    /** The hub holds the machine's data (it has moved). */
    readonly held?: boolean;
  }[];
  readonly answers: ReadonlyMap<MachineId | null, InstanceAccounts>;
  readonly settings: (
    machine: MachineId | null,
  ) => Pick<Settings, 'defaultAccount' | 'accountLabels'> & Partial<Pick<Settings, 'autoAccount'>>;
}

/**
 * One group per instance, each from its own answer: accounts and sign-in belong to the machine
 * that holds the config dir. An instance that has not answered yet, or is offline, still gets its
 * group, with its last rows when it had answered.
 */
export const accountGroups = ({
  instances,
  answers,
  settings,
}: AccountGroupsInput): AccountGroup[] =>
  instances.map(({ machine, name, online, held = false }) => {
    const answer = answers.get(machine);
    const { defaultAccount, accountLabels, autoAccount = false } = settings(machine);
    const accounts = answer?.accounts ?? null;
    const known = accounts?.map((a) => ({ name: a.name, identity: a.email })) ?? [];
    const defaultName = defaultAccount === null ? null : resolveAccountRef(known, defaultAccount);
    const rows =
      accounts?.map((a): AccountRow => {
        const label = accountLabelOf(accountLabels, { name: a.name, identity: a.email }) ?? null;
        return {
          name: a.name,
          title: a.email ?? label ?? a.name,
          label,
          email: a.email,
          plan: a.plan,
          signedIn: a.signedIn,
          isDefault: defaultAccount === null ? a.active : a.name === defaultName,
          login: a.login,
          sameLoginAs: sameLoginAs(known, a.name),
        };
      }) ?? null;
    return {
      machine,
      machineName: name,
      online,
      rows,
      loading: answer?.loading ?? false,
      error: answer?.error ?? null,
      missingDefault:
        accounts !== null && defaultAccount !== null && defaultName === null
          ? defaultAccount
          : null,
      followsActive: defaultAccount === null,
      ownSettings: !held,
      automaticDefault: held && autoAccount && defaultAccount !== null,
    };
  });

/** `max` → `Max`. */
export const planName = (plan: string): string =>
  plan === '' ? plan : `${plan[0]?.toUpperCase() ?? ''}${plan.slice(1)}`;

/** The label patch for a typed label: blank or the account's own name removes the label. */
export const labelFor = (name: string, typed: string): string | null => {
  const label = typed.trim();
  return label === '' || label === name ? null : label;
};
