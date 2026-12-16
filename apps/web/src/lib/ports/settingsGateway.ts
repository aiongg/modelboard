import type {
  Account,
  MachineId,
  ModelOption,
  QuotaResponse,
  Settings,
  TranscriptRetention,
  UpdateSettingsPatch,
} from '@modelboard/shared';

/**
 * Defaults for new agents and the choices behind them. `machine` names the instance a call goes
 * to; `null` is this one. Rejects with `GatewayError`.
 */
export interface SettingsGateway {
  getSettings(machine?: MachineId | null): Promise<Settings>;
  updateSettings(patch: UpdateSettingsPatch, machine?: MachineId | null): Promise<Settings>;
  listAccounts(machine?: MachineId | null): Promise<Account[]>;
  /**
   * The accounts of a machine whose data the hub holds, read on that machine
   * (`/api/claude-accounts?machine=`).
   */
  listHeldAccounts(machine: MachineId): Promise<Account[]>;
  listModels(machine?: MachineId | null): Promise<ModelOption[]>;
  /** Plan usage per account; may start a refresh that a later call returns. */
  listQuota(machine?: MachineId | null): Promise<QuotaResponse>;
  /** How long Claude Code keeps chat history, per account. */
  getTranscriptRetention(machine?: MachineId | null): Promise<TranscriptRetention[]>;
}
