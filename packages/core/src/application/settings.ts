import { accountLabelOf, applySettingsPatch } from '@modelboard/shared';
import type { Account, QuotaResponse, Settings, UpdateSettingsPatch } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';
import { readQuota } from './quota.ts';

export const makeSettingsUseCases = ({ repos, tx, boardEvents, accounts, quota }: CoreDeps) => ({
  getSettings: (): Promise<Settings> => repos.settings.get(),

  updateSettings: async (patch: UpdateSettingsPatch): Promise<Settings> => {
    const settings = await tx.run(async (r) => {
      const next = applySettingsPatch(await r.settings.get(), patch);
      await r.settings.save(next);
      return next;
    });
    boardEvents.publishBoard({ type: 'settings.changed' });
    return settings;
  },

  /** Each account under its display name, when one is set. */
  listAccounts: async (): Promise<Account[]> => {
    const [list, settings] = await Promise.all([accounts.list(), repos.settings.get()]);
    return list.map((a) => ({ ...a, label: accountLabelOf(settings.accountLabels, a) ?? a.label }));
  },

  /** Plan usage per account; an account whose folder can't be found has no reading. */
  listQuota: (): Promise<QuotaResponse> => readQuota(accounts, quota),
});

export type SettingsUseCases = ReturnType<typeof makeSettingsUseCases>;
