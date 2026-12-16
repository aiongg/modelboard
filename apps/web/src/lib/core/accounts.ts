import {
  accountRefOf,
  accountTitle,
  findAccount,
  sameAccount,
  STORE_ACCOUNT_EMAILS,
} from '@modelboard/shared';
import type { Account, AccountRef, MachineId } from '@modelboard/shared';

/** An account as the pickers list it; `missingOn` marks a login this machine does not have. */
export interface PickerAccount extends Account {
  /** The machine (by name) where this login is not signed in; the row can't be picked. */
  readonly missingOn?: string;
}

export interface AccountChoice {
  /** What picking it stores (`accountRefOf`); null: the agent follows whichever account is active. */
  value: AccountRef | null;
  /** Unique among the rows of one list. */
  key: string;
  /** The login email; "Unknown login (name)" when that is not known. */
  label: string;
  /** The owner's label for it, when set. */
  detail: string | null;
  /** "Not signed in here", or on the machine where the login is missing; null when fine. */
  note: string | null;
  /** The row can't be picked: the login is not on this machine. */
  unavailable: boolean;
  /** Whether to show the plan usage of `value`. */
  showUsage: boolean;
}

/** What the owner's own label adds to the title, if anything. */
const labelExtra = (a: Account): string | null => (a.label === a.name ? null : a.label);

/**
 * The rows of the account list. "Active account" points at one of the named rows, so it shows
 * no plan usage of its own while that row is listed. With `followActive` off it is left out
 * while there are named rows to pick. `storeEmails`: `STORE_ACCOUNT_EMAILS`.
 */
export const accountChoices = (
  accounts: readonly PickerAccount[],
  followActive = true,
  storeEmails = STORE_ACCOUNT_EMAILS,
): AccountChoice[] => {
  const active = accounts.find((a) => a.active);
  return [
    ...(followActive || accounts.length === 0
      ? [
          {
            value: null,
            key: '',
            label: 'Active account',
            detail: active === undefined ? null : accountTitle(active),
            note: null,
            unavailable: false,
            showUsage: active === undefined,
          },
        ]
      : []),
    ...accounts.map((a) => ({
      value: a.missingOn === undefined ? accountRefOf(a, storeEmails) : null,
      key: a.missingOn === undefined ? `name:${a.name}` : `login:${a.identity ?? a.name}`,
      label: a.identity ?? `Unknown login (${a.name})`,
      detail: labelExtra(a),
      note:
        a.missingOn !== undefined
          ? `Not signed in on ${a.missingOn}`
          : a.signedIn === false
            ? 'Not signed in here'
            : null,
      unavailable: a.missingOn !== undefined,
      showUsage: a.missingOn === undefined,
    })),
  ];
};

/** Whether the row is the agent's account `account` (null: the active one), by login. */
export const isPicked = (
  choice: AccountChoice,
  account: AccountRef | null,
  accounts: readonly Account[],
): boolean => !choice.unavailable && sameAccount(accounts, choice.value, account);

/** What an agent's account is called: the login email, else the name or owner label; '' if unknown. */
export const accountLabel = (accounts: readonly Account[], account: AccountRef | null): string => {
  const found = account === null ? accounts.find((a) => a.active) : findAccount(accounts, account);
  return found === undefined ? (account ?? '') : accountTitle(found);
};

/** One instance's accounts, `null` for this instance. */
export interface LoginSource {
  machine: MachineId | null;
  accounts: readonly Account[];
}

const sameLogin = (
  a: { uuid: string | null; email: string | null },
  b: { uuid: string | null; email: string | null },
): boolean =>
  (a.uuid !== null && a.uuid === b.uuid) ||
  (a.email !== null && b.email !== null && a.email.toLowerCase() === b.email.toLowerCase());

/**
 * `own` plus a row, marked `missingOn`, for each login that `others` have signed in and `own`
 * does not: one login is one account across machines (same account UUID, else same email), so
 * the list shows it everywhere and says where it can't be used. An account without either
 * can't be recognised and is left out.
 */
export const withMissingLogins = (
  machine: MachineId | null,
  own: readonly Account[],
  others: readonly LoginSource[],
  machineName: string,
  uuidOf: (machine: MachineId | null, account: string) => string | null = () => null,
): PickerAccount[] => {
  const known = own.map((a) => ({ uuid: uuidOf(machine, a.name), email: a.identity }));
  const missing: PickerAccount[] = [];
  for (const source of others) {
    for (const a of source.accounts) {
      const login = { uuid: uuidOf(source.machine, a.name), email: a.identity };
      if (a.signedIn === false || (login.uuid === null && login.email === null)) continue;
      if (known.some((k) => sameLogin(k, login))) continue;
      known.push(login);
      missing.push({ ...a, active: false, signedIn: false, missingOn: machineName });
    }
  }
  return [...own, ...missing];
};
