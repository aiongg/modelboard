import {
  accountRefOf,
  accountTitle,
  findAccount,
  sameAccount,
  STORE_ACCOUNT_EMAILS,
} from '@modelboard/shared';
import type { Account, AccountRef } from '@modelboard/shared';

export interface AccountChoice {
  /** What picking it stores (`accountRefOf`); null: the agent follows whichever account is active. */
  value: AccountRef | null;
  /** Unique among the rows of one list. */
  key: string;
  /** The login email; "Unknown login (name)" when that is not known. */
  label: string;
  /** The owner's label for it, when set. */
  detail: string | null;
  /** "Not signed in here"; null when fine. */
  note: string | null;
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
  accounts: readonly Account[],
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
            showUsage: active === undefined,
          },
        ]
      : []),
    ...accounts.map((a) => ({
      value: accountRefOf(a, storeEmails),
      key: `name:${a.name}`,
      label: a.identity ?? `Unknown login (${a.name})`,
      detail: labelExtra(a),
      note: a.signedIn === false ? 'Not signed in here' : null,
      showUsage: true,
    })),
  ];
};

/** Whether the row is the agent's account `account` (null: the active one), by login. */
export const isPicked = (
  choice: AccountChoice,
  account: AccountRef | null,
  accounts: readonly Account[],
): boolean => sameAccount(accounts, choice.value, account);

/** What an agent's account is called: the login email, else the name or owner label; '' if unknown. */
export const accountLabel = (accounts: readonly Account[], account: AccountRef | null): string => {
  const found = account === null ? accounts.find((a) => a.active) : findAccount(accounts, account);
  return found === undefined ? (account ?? '') : accountTitle(found);
};

/**
 * A machine's accounts as the pickers list them: one row per login. Two account folders signed in
 * to the same email are one login, listed once under the active folder, else the first.
 */
export const onePerLogin = (accounts: readonly Account[]): Account[] => {
  const keep = new Map<string, Account>();
  for (const a of accounts) {
    if (a.identity === null) continue;
    const key = a.identity.toLowerCase();
    const kept = keep.get(key);
    if (kept === undefined || (a.active && !kept.active)) keep.set(key, a);
  }
  return accounts.filter((a) => a.identity === null || keep.get(a.identity.toLowerCase()) === a);
};
