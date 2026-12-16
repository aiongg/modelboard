import type { Account, Settings } from '@modelboard/shared';

/** The account this computer's new chats use: the default, else the one reported as active. */
export const currentAccountName = (
  settings: Pick<Settings, 'defaultAccount'>,
  accounts: readonly Pick<Account, 'name' | 'active'>[],
): string | null => settings.defaultAccount ?? accounts.find((a) => a.active)?.name ?? null;

/** The short mark on the current account. */
export const currentAccountMark = (settings: Pick<Settings, 'autoAccount'>): string =>
  settings.autoAccount ? 'current · automatic' : 'current';
