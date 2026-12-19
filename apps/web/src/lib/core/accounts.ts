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
  /** The account's name; null for "Active account". */
  name: string | null;
  /** Unique among the rows of one list. */
  key: string;
  /** The login email; "Unknown login (name)" when that is not known. */
  label: string;
  /** The owner's label for it, when set; the account's name when another shares its login. */
  detail: string | null;
  /** "Not signed in here", or the other accounts on the same login; null when fine. */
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
            name: null,
            key: '',
            label: 'Active account',
            detail: active === undefined ? null : accountTitle(active),
            note: null,
            showUsage: active === undefined,
          },
        ]
      : []),
    ...accounts.map((a) => {
      const shared = sameLoginAs(accounts, a.name);
      return {
        value: accountRefOf(a, storeEmails),
        name: a.name,
        key: `name:${a.name}`,
        label: a.identity ?? `Unknown login (${a.name})`,
        detail: labelExtra(a) ?? (shared.length > 0 ? a.name : null),
        note:
          a.signedIn === false
            ? 'Not signed in here'
            : shared.length > 0
              ? `Same login as ${shared.join(', ')}`
              : null,
        showUsage: true,
      };
    }),
  ];
};

/**
 * Whether the row is the agent's account `account` (null: the active one): by name when `account`
 * names one of `accounts`, so two accounts on one login are told apart; else by login.
 */
export const isPicked = (
  choice: AccountChoice,
  account: AccountRef | null,
  accounts: readonly Account[],
): boolean =>
  choice.name !== null && account !== null && accounts.some((a) => a.name === account)
    ? choice.name === account
    : sameAccount(accounts, choice.value, account);

/** What an agent's account is called: the login email, else the name or owner label; '' if unknown. */
export const accountLabel = (accounts: readonly Account[], account: AccountRef | null): string => {
  const found = account === null ? accounts.find((a) => a.active) : findAccount(accounts, account);
  return found === undefined ? (account ?? '') : accountTitle(found);
};

/**
 * The other accounts of the same machine signed in to the same login email as `name`: two config
 * folders on one login, which the owner should sign in again to tell apart.
 */
export const sameLoginAs = (
  accounts: readonly Pick<Account, 'name' | 'identity'>[],
  name: string,
): string[] => {
  const email = accounts.find((a) => a.name === name)?.identity?.toLowerCase() ?? null;
  return email === null
    ? []
    : accounts
        .filter((a) => a.name !== name && a.identity?.toLowerCase() === email)
        .map((a) => a.name);
};
