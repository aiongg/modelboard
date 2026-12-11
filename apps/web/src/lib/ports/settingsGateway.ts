import type {
  Account,
  MachineId,
  ModelOption,
  Settings,
  UpdateSettingsPatch,
} from '@modelboard/shared';

/**
 * Defaults for new agents and the choices behind them. `machine` names the instance a call goes
 * to; `null` is this one. Rejects with `GatewayError`.
 */
export interface SettingsGateway {
  getSettings(machine?: MachineId | null): Promise<Settings>;
  updateSettings(patch: UpdateSettingsPatch): Promise<Settings>;
  listAccounts(machine?: MachineId | null): Promise<Account[]>;
  listModels(machine?: MachineId | null): Promise<ModelOption[]>;
}
