import type {
  Account,
  ModelOption,
  Settings,
  TranscriptRetention,
  UpdateSettingsPatch,
} from '@modelboard/shared';

/** Defaults for new agents and the choices behind them. Rejects with `GatewayError`. */
export interface SettingsGateway {
  getSettings(): Promise<Settings>;
  updateSettings(patch: UpdateSettingsPatch): Promise<Settings>;
  listAccounts(): Promise<Account[]>;
  listModels(): Promise<ModelOption[]>;
  /** How long Claude Code keeps chat history, per account. */
  getTranscriptRetention(): Promise<TranscriptRetention[]>;
}
