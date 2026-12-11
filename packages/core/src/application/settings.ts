import { applySettingsPatch } from '@modelboard/shared';
import type { Account, QuotaResponse, Settings, UpdateSettingsPatch } from '@modelboard/shared';
import type { AccountDir } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

export const makeSettingsUseCases = ({ repos, tx, accounts, quota }: CoreDeps) => ({
  getSettings: (): Promise<Settings> => repos.settings.get(),

  updateSettings: (patch: UpdateSettingsPatch): Promise<Settings> =>
    tx.run(async (r) => {
      const settings = applySettingsPatch(await r.settings.get(), patch);
      await r.settings.save(settings);
      return settings;
    }),

  /** Each account under its display name, when one is set. */
  listAccounts: async (): Promise<Account[]> => {
    const [list, settings] = await Promise.all([accounts.list(), repos.settings.get()]);
    return list.map((a) => ({ ...a, label: settings.accountLabels[a.name] ?? a.label }));
  },

  /** Plan usage per account; an account whose folder can't be found has no reading. */
  listQuota: async (): Promise<QuotaResponse> => {
    const list = await accounts.list();
    const dirs = await Promise.all(
      list.map(async (a): Promise<AccountDir> => ({
        name: a.name,
        identity: a.identity,
        configDir: await accounts.configDir(a.name).catch(() => null),
      })),
    );
    return quota.read(dirs);
  },
});

export type SettingsUseCases = ReturnType<typeof makeSettingsUseCases>;
