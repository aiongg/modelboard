import { resolveAccountRef } from '@modelboard/shared';
import type { Account, AccountRef, MachineId, Settings } from '@modelboard/shared';

/**
 * The name of the account this computer's new chats use: the default's, else the one reported
 * as active. A default this computer's accounts don't resolve stays as stored.
 */
export const currentAccountName = (
  settings: Pick<Settings, 'defaultAccount'>,
  accounts: readonly Pick<Account, 'name' | 'identity' | 'active'>[],
): string | null =>
  settings.defaultAccount === null
    ? (accounts.find((a) => a.active)?.name ?? null)
    : (resolveAccountRef(accounts, settings.defaultAccount) ?? settings.defaultAccount);

/** The short mark on the current account. */
export const currentAccountMark = (settings: Pick<Settings, 'autoAccount'>): string =>
  settings.autoAccount ? 'current · automatic' : 'current';

/** A paired machine's automatic account, by reference. */
export interface MachineCurrentAccount {
  readonly machine: MachineId;
  readonly ref: AccountRef;
}

/**
 * The account the host keeps for each machine the hub holds (`held`, in that order) while
 * `autoAccount` is on. A machine it has picked none for is left out.
 */
export const machineCurrentAccounts = (
  settings: Pick<Settings, 'autoAccount' | 'machineAccounts'>,
  held: readonly MachineId[],
): MachineCurrentAccount[] => {
  if (!settings.autoAccount) return [];
  return held.flatMap((machine) => {
    const ref = settings.machineAccounts[machine];
    return ref === undefined ? [] : [{ machine, ref }];
  });
};

/** An account in use for new chats, as titled in a list; `where` names its machine when several are shown. */
export interface CurrentMark {
  readonly title: string;
  readonly mark: string;
  readonly where: string | null;
}

/** `title` followed by the marks of every current account with that title. */
export const markedAccountName = (title: string, currents: readonly CurrentMark[]): string => {
  const marks = currents
    .filter((c) => c.title === title)
    .map((c) => (c.where === null ? c.mark : `${c.mark} on ${c.where}`));
  return marks.length === 0 ? title : `${title} · ${marks.join(' · ')}`;
};
