import { resolveAccountRef } from '@modelboard/shared';
import type { Account, Settings } from '@modelboard/shared';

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
