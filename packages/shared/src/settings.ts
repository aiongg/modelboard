import { z } from 'zod';
import { AccountName, Effort, EFFORTS, ModelId } from './agent.ts';
import { WindowSize } from './board-item.ts';

export const HANDOFF_INSTRUCTION_MAX = 4_000;

/** What an automatic handoff turn asks for when the user has set no instruction of their own. */
export const DEFAULT_HANDOFF_INSTRUCTION =
  'Automatic request, not from the user: this chat has been idle and its context is large, so ' +
  'the user may continue in a new session. Reply with a handoff for that session, as your ' +
  'reply itself: self-contained, covering the goal, decisions made and instructions from the ' +
  'user that still apply, the state of the work (what is done, what is in progress, which ' +
  'files), and the next steps. Do not write files or change anything.';

/** The text an automatic handoff turn sends. */
export const handoffInstruction = (settings: Pick<Settings, 'handoffInstruction'>): string =>
  settings.handoffInstruction.trim() || DEFAULT_HANDOFF_INSTRUCTION;

export const Settings = z.object({
  defaultModel: ModelId,
  defaultEffort: Effort,
  /** Null: use whichever account `claude-account` reports as active. */
  defaultAccount: AccountName.nullable(),
  /**
   * A chat counts as cold this long after its last turn ended: its prompt cache has expired,
   * so the next message writes the whole context to the cache again.
   */
  coldAfterMinutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60),
  /** A cold chat with at least this much context offers to pick up in a new chat. */
  coldContextTokens: z.number().int().min(0),
  /**
   * A chat with at least `coldContextTokens` of context that has been idle `handoffAfterMinutes`
   * gets one turn asking for a handoff, while its prompt cache is still warm.
   */
  autoHandoff: z.boolean(),
  handoffAfterMinutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60),
  /** What the handoff turn sends, e.g. a slash command; empty: `DEFAULT_HANDOFF_INSTRUCTION`. */
  handoffInstruction: z.string().max(HANDOFF_INSTRUCTION_MAX),
  /** The size of new agent, GitHub and file windows, whoever opens them. */
  windowSize: WindowSize,
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  defaultModel: 'sonnet',
  defaultEffort: 'medium',
  defaultAccount: null,
  coldAfterMinutes: 55,
  coldContextTokens: 150_000,
  autoHandoff: true,
  handoffAfterMinutes: 50,
  handoffInstruction: '',
  windowSize: 'medium',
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
