import type { Account, ModelOption, Settings, UpdateSettingsPatch } from '@modelboard/shared';

/** Defaults for new agents and the choices behind them. Rejects with `GatewayError`. */
export interface SettingsGateway {
  getSettings(): Promise<Settings>;
  updateSettings(patch: UpdateSettingsPatch): Promise<Settings>;
  listAccounts(): Promise<Account[]>;
  listModels(): Promise<ModelOption[]>;
}
