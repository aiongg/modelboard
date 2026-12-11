import type { Account, QuotaResponse, Settings, UpdateSettingsPatch } from '@modelboard/shared';
import type { AccountDir } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

export const makeSettingsUseCases = ({ repos, tx, accounts, quota }: CoreDeps) => ({
  getSettings: (): Promise<Settings> => repos.settings.get(),

  updateSettings: (patch: UpdateSettingsPatch): Promise<Settings> =>
    tx.run(async (r) => {
      const current = await r.settings.get();
      const settings: Settings = {
        defaultModel: patch.defaultModel ?? current.defaultModel,
        defaultEffort: patch.defaultEffort ?? current.defaultEffort,
        defaultAccount:
          patch.defaultAccount === undefined ? current.defaultAccount : patch.defaultAccount,
        coldAfterMinutes: patch.coldAfterMinutes ?? current.coldAfterMinutes,
        coldContextTokens: patch.coldContextTokens ?? current.coldContextTokens,
        autoHandoff: patch.autoHandoff ?? current.autoHandoff,
        handoffAfterMinutes: patch.handoffAfterMinutes ?? current.handoffAfterMinutes,
        handoffInstruction: patch.handoffInstruction ?? current.handoffInstruction,
        windowSize: patch.windowSize ?? current.windowSize,
        codeWidth: patch.codeWidth ?? current.codeWidth,
      };
      await r.settings.save(settings);
      return settings;
    }),

  listAccounts: (): Promise<Account[]> => accounts.list(),

  /** Plan usage per account; an account whose folder can't be found has none. */
  listQuota: async (): Promise<QuotaResponse> => {
    const list = await accounts.list();
    const dirs = await Promise.all(
      list.map((a) =>
        accounts.configDir(a.name).then(
          (configDir): AccountDir => ({ name: a.name, configDir }),
          () => null,
        ),
      ),
    );
    return quota.read(dirs.filter((d) => d !== null));
  },
});

export type SettingsUseCases = ReturnType<typeof makeSettingsUseCases>;
