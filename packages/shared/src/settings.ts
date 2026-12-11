import { z } from 'zod';
import { AccountName, Effort, EFFORTS, ModelId } from './agent.ts';

export const Settings = z.object({
  defaultModel: ModelId,
  defaultEffort: Effort,
  /** Null: use whichever account `claude-account` reports as active. */
  defaultAccount: AccountName.nullable(),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  defaultModel: 'sonnet',
  defaultEffort: 'medium',
  defaultAccount: null,
};

export const UpdateSettingsPatch = Settings.partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateSettingsPatch = z.infer<typeof UpdateSettingsPatch>;

/** A Claude login known to `claude-account`. */
export const Account = z.object({
  name: AccountName,
  label: z.string().min(1),
  /** Login email, when known. */
  identity: z.string().nullable(),
  active: z.boolean(),
});
export type Account = z.infer<typeof Account>;

export const ModelOption = z.object({
  id: ModelId,
  displayName: z.string().min(1),
  efforts: z.array(Effort).min(1),
  defaultEffort: Effort,
});
export type ModelOption = z.infer<typeof ModelOption>;

/** Offered when the agent host cannot be asked for its model list. */
export const FALLBACK_MODELS: readonly ModelOption[] = [
  { id: 'sonnet', displayName: 'Sonnet', efforts: [...EFFORTS], defaultEffort: 'medium' },
  { id: 'opus', displayName: 'Opus', efforts: [...EFFORTS], defaultEffort: 'medium' },
  { id: 'haiku', displayName: 'Haiku', efforts: [...EFFORTS], defaultEffort: 'medium' },
];
