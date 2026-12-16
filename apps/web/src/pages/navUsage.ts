import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { SettingsStore } from '../lib/state/settingsStore.svelte.ts';
import { quotaView } from '../lib/core/quota.ts';
import { quotaSources } from './agentChat.ts';

/** What the side nav's usage badge shows: the active account's 5-hour limit on this instance. */
export const navUsage = (
  settings: SettingsStore,
  now: number,
): { percent: number; warn: boolean } | null => {
  const account = settings.of(null).accounts.find((a) => a.active)?.name;
  const shared = account === undefined ? null : settings.quota(null, account);
  if (shared === null) return null;
  const view = quotaView(shared.reading, now);
  return { percent: Math.round(view.fiveHour.percent), warn: view.warn };
};

/** Asks for the accounts and their plan usage; the store limits how often it asks. */
export const loadNavUsage = (settings: SettingsStore, machines: MachinesStore): void => {
  void settings.refreshAccounts(null);
  settings.loadQuotaFrom(quotaSources(machines).asked());
};
