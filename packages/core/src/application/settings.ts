import type { Account, Settings, UpdateSettingsPatch } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

export const makeSettingsUseCases = ({ repos, tx, accounts }: CoreDeps) => ({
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
});

export type SettingsUseCases = ReturnType<typeof makeSettingsUseCases>;
