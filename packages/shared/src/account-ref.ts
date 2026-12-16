import type { AccountName, AccountRef } from './agent.ts';
import type { Account } from './settings.ts';

/**
 * Whether new writes store an account by its login email (`accountRefOf`), and each agent host
 * rewrites its own rows' account names to emails at startup. Off while workers of releases before
 * `AccountRef` may still run: their schema rejects an '@' in `Agent.account`, `freshStart.from`
 * and `InternalConfigInput`, so a stored email would fail every read of that row. A later
 * release turns it on once no such worker is left.
 */
export const STORE_ACCOUNT_EMAILS = false as boolean;

/** What resolving needs of an account. */
type Known = Pick<Account, 'name' | 'identity'>;

/** A login email rather than an account name. */
export const isLoginEmail = (ref: string): boolean => ref.includes('@');

/**
 * The account of `accounts` (one machine's) that `ref` points at: a login email matches the
 * account signed in as it (case-insensitive), a name matches the account of that name.
 */
export const findAccount = <A extends Known>(
  accounts: readonly A[],
  ref: AccountRef,
): A | undefined => {
  if (!isLoginEmail(ref)) return accounts.find((a) => a.name === ref);
  const email = ref.toLowerCase();
  return accounts.find((a) => a.identity?.toLowerCase() === email);
};

/** The name of the account `ref` points at on the machine `accounts` lists; null if none. */
export const resolveAccountRef = (
  accounts: readonly Known[],
  ref: AccountRef,
): AccountName | null => findAccount(accounts, ref)?.name ?? null;

/** What tells logins apart: the login email when known, else the account name. */
const loginKey = (accounts: readonly Known[], ref: AccountRef): string => {
  if (isLoginEmail(ref)) return `login:${ref.toLowerCase()}`;
  const identity = findAccount(accounts, ref)?.identity ?? null;
  return identity === null ? `name:${ref}` : `login:${identity.toLowerCase()}`;
};

/**
 * Whether two references (null: the active account) are the same login on the machine
 * `accounts` lists. A name and an email match when that machine's account of the name is
 * signed in as the email. Pass no accounts for another machine's rows: then only equal
 * references match.
 */
export const sameAccount = (
  accounts: readonly Known[],
  a: AccountRef | null,
  b: AccountRef | null,
): boolean => {
  if (a === null || b === null) return a === b;
  return a === b || loginKey(accounts, a) === loginKey(accounts, b);
};

const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** What a new write stores for the account: its login email when known and stored, else its name. */
export const accountRefOf = (account: Known, storeEmails = STORE_ACCOUNT_EMAILS): AccountRef =>
  storeEmails &&
  account.identity !== null &&
  account.identity.length <= 254 &&
  EMAIL.test(account.identity)
    ? account.identity
    : account.name;

/** The owner's label for the account: kept by its login email or, from earlier writes, its name. */
export const accountLabelOf = (
  labels: Readonly<Record<string, string>>,
  account: Known,
): string | undefined => {
  const email = account.identity?.toLowerCase();
  const byEmail =
    email === undefined
      ? undefined
      : Object.entries(labels).find(([key]) => key.toLowerCase() === email)?.[1];
  return byEmail ?? labels[account.name];
};
