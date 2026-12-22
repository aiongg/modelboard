import { z } from 'zod';
import { AccountLabel } from './accounts.ts';
import { AccountName, AccountRef, Effort, EFFORTS, ModelId } from './agent.ts';
import { WindowSize } from './board-item.ts';
import { MachineId, ProjectId } from './ids.ts';
import { ProjectLink } from './project.ts';

export const HANDOFF_INSTRUCTION_MAX = 4_000;

const HANDOFF_REPLY =
  'Reply with a handoff for that session, as your reply itself: self-contained, covering the ' +
  'goal, decisions made and instructions from the user that still apply, the state of the work ' +
  '(what is done, what is in progress, which files), and the next steps. Do not write files or ' +
  'change anything.';

/** What an automatic handoff turn asks for when the user has set no instruction of their own. */
export const DEFAULT_HANDOFF_INSTRUCTION =
  'Automatic request, not from the user: this chat has been idle and its context is large, so ' +
  `the user may continue in a new session. ${HANDOFF_REPLY}`;

/** What a handoff the user asked for sends when they have set no instruction of their own. */
export const DEFAULT_MANUAL_HANDOFF_INSTRUCTION = `The user asks for a handoff: they will continue this work in a new session. ${HANDOFF_REPLY}`;

const TASK_HANDOFF_CALL =
  'Call the handoff tool: a self-contained summary (the goal, decisions made and instructions ' +
  'from the user that still apply, what is done and in progress, which files), the next step ' +
  'and the open questions. The next session on this task starts from it. Do not change ' +
  'anything else.';

/** What a handoff turn of a session on a task sends: the next session starts from its handoff. */
export const TASK_HANDOFF_INSTRUCTION = `Automatic request, not from the user: this session has been idle and its context is large, so the task continues in a new session. ${TASK_HANDOFF_CALL}`;
export const TASK_MANUAL_HANDOFF_INSTRUCTION = `The user asks for a handoff: the task continues in a new session. ${TASK_HANDOFF_CALL}`;

/**
 * The text a handoff turn sends. A chat's: the user's own instruction for both kinds, else the
 * built-in one for an automatic or a `manual` (user-requested) handoff. A task session's asks
 * for the handoff tool, which starts the next session on the task.
 */
export const handoffInstruction = (
  settings: Pick<Settings, 'handoffInstruction'>,
  manual = false,
  onTask = false,
): string => {
  if (onTask) return manual ? TASK_MANUAL_HANDOFF_INSTRUCTION : TASK_HANDOFF_INSTRUCTION;
  return (
    settings.handoffInstruction.trim() ||
    (manual ? DEFAULT_MANUAL_HANDOFF_INSTRUCTION : DEFAULT_HANDOFF_INSTRUCTION)
  );
};

export const CODE_WIDTHS = ['80', '100', '120', 'none'] as const;
/** How many columns "fit width" gives a file window's code; `none` fits the longest line. */
export const CodeWidth = z.enum(CODE_WIDTHS);
export type CodeWidth = z.infer<typeof CodeWidth>;

/** The column limit of a `CodeWidth`; null for no limit. */
export const codeWidthColumns = (width: CodeWidth): number | null =>
  width === 'none' ? null : Number(width);

/** Turns a machine runs at once when nothing sets its limit. */
export const DEFAULT_MAX_RUNNING_AGENTS = 20;
export const MAX_RUNNING_AGENTS_MAX = 200;
/** How many agents may be in a turn at once on one machine; further turns wait as `queued`. */
export const MaxRunningAgents = z.number().int().min(1).max(MAX_RUNNING_AGENTS_MAX);

/** A session is reminded again each time its context grows by this much past the threshold. */
export const HANDOFF_REMINDER_STEP = 50_000;
export const HANDOFF_REMINDER_MIN_TOKENS = 50_000;
export const DEFAULT_REMIND_BUSY_ABOVE_TOKENS = 250_000;
const RemindBusyAboveTokens = z.number().int().min(HANDOFF_REMINDER_MIN_TOKENS).nullable();

const SettingsFields = z.object({
  defaultModel: ModelId,
  defaultEffort: Effort,
  /** Null: use whichever account `claude-account` reports as active. */
  defaultAccount: AccountRef.nullable(),
  /**
   * The agent host keeps `defaultAccount` on the account `chooseAccount` picks, and moves a chat
   * whose account is full (`chatFullPercent`) to it at the chat's next turn.
   */
  autoAccount: z.boolean(),
  /** New chats skip an account at or over this share of its 5-hour or weekly limit. */
  newChatFullPercent: z.number().min(1).max(100),
  /** A chat moves off its account at its next turn once the account is at or over this share. */
  chatFullPercent: z.number().min(1).max(100),
  /**
   * A chat moved to another account with at most this much context resumes its conversation
   * there; a larger one starts a new conversation with a summary of the earlier one.
   */
  handoffAboveTokens: z.number().int().min(0),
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
  /**
   * A session at work whose context reaches this is asked, between tool calls, to reach a
   * stopping point and hand off, and again at each further `HANDOFF_REMINDER_STEP`; null: never.
   */
  remindBusyAboveTokens: RemindBusyAboveTokens,
  /**
   * What a handoff turn sends, automatic or asked for, e.g. a slash command; empty: the built-in
   * instruction (`handoffInstruction`).
   */
  handoffInstruction: z.string().max(HANDOFF_INSTRUCTION_MAX),
  /** The size of new agent, GitHub and file windows, whoever opens them. */
  windowSize: WindowSize,
  /** The most columns of code "fit width" makes room for. */
  codeWidth: CodeWidth,
  /** Display names of this machine's Claude accounts, by login email or account name. */
  accountLabels: z.record(AccountRef, AccountLabel),
  /** Manual project grouping, by project id; kept on the hub and read for every machine. */
  projectLinks: z.record(ProjectId, ProjectLink),
  /** This computer's limit; null: the agent host's `MAX_RUNNING_AGENTS`. */
  maxRunningAgents: MaxRunningAgents.nullable(),
  /**
   * Limits of the machines whose agents this computer runs, by machine id; one that is not
   * listed has `DEFAULT_MAX_RUNNING_AGENTS`.
   */
  machineMaxRunningAgents: z.record(MachineId, MaxRunningAgents),
});

/**
 * As stored and sent by other releases: fields added later get their `DEFAULT_SETTINGS` value.
 */
export const Settings = SettingsFields.extend({
  autoAccount: z.boolean().default(true),
  newChatFullPercent: z.number().min(1).max(100).default(98),
  chatFullPercent: z.number().min(1).max(100).default(99),
  handoffAboveTokens: z.number().int().min(0).default(200_000),
  remindBusyAboveTokens: RemindBusyAboveTokens.default(DEFAULT_REMIND_BUSY_ABOVE_TOKENS),
  codeWidth: CodeWidth.default('100'),
  accountLabels: z.record(AccountRef, AccountLabel).default({}),
  projectLinks: z.record(ProjectId, ProjectLink).default({}),
  maxRunningAgents: MaxRunningAgents.nullable().default(null),
  machineMaxRunningAgents: z.record(MachineId, MaxRunningAgents).default({}),
  /**
   * Each paired machine's automatic account, by machine id: what `defaultAccount` is for this
   * computer. The agent host keeps it while `autoAccount` is on; the owner never sets it.
   */
  machineAccounts: z.record(MachineId, AccountRef).default({}),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  defaultModel: 'sonnet',
  defaultEffort: 'medium',
  defaultAccount: null,
  autoAccount: true,
  newChatFullPercent: 98,
  chatFullPercent: 99,
  handoffAboveTokens: 200_000,
  coldAfterMinutes: 55,
  coldContextTokens: 150_000,
  autoHandoff: true,
  handoffAfterMinutes: 50,
  remindBusyAboveTokens: DEFAULT_REMIND_BUSY_ABOVE_TOKENS,
  handoffInstruction: '',
  windowSize: 'medium',
  codeWidth: '100',
  accountLabels: {},
  projectLinks: {},
  machineAccounts: {},
  maxRunningAgents: null,
  machineMaxRunningAgents: {},
};

/**
 * Changes the fields it names. Records change only the entries they name: a value sets one, null
 * removes it.
 */
export const UpdateSettingsPatch = SettingsFields.partial()
  .extend({
    accountLabels: z.record(AccountRef, AccountLabel.nullable()).optional(),
    projectLinks: z.record(ProjectId, ProjectLink.nullable()).optional(),
    machineMaxRunningAgents: z.record(MachineId, MaxRunningAgents.nullable()).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    error: 'Patch must change at least one field',
  });
export type UpdateSettingsPatch = z.infer<typeof UpdateSettingsPatch>;

/** `current` with the patch's entries set, and those it gives as null removed. */
const mergeEntries = (
  current: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries({ ...current, ...patch }).filter(([, value]) => value !== null),
  );

export const applySettingsPatch = (current: Settings, patch: UpdateSettingsPatch): Settings => {
  const { accountLabels, projectLinks, machineMaxRunningAgents, ...fields } = patch;
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) next[key] = value;
  if (accountLabels !== undefined) {
    next['accountLabels'] = mergeEntries(current.accountLabels, accountLabels);
  }
  if (projectLinks !== undefined) {
    next['projectLinks'] = mergeEntries(current.projectLinks, projectLinks);
  }
  if (machineMaxRunningAgents !== undefined) {
    next['machineMaxRunningAgents'] = mergeEntries(
      current.machineMaxRunningAgents,
      machineMaxRunningAgents,
    );
  }
  return next as Settings;
};

/** A Claude login known to `claude-account`. */
export const Account = z.object({
  name: AccountName,
  label: z.string().min(1),
  /** Login email, when known. */
  identity: z.string().nullable(),
  /** Whether it is signed in on this machine; null when unknown. */
  signedIn: z.boolean().nullable().default(null),
  active: z.boolean(),
});
export type Account = z.infer<typeof Account>;

/** What identifies an account to the owner: its login email, else its label (its name by default). */
export const accountTitle = (
  account: Pick<Account, 'name' | 'identity'> & { label?: string },
): string => account.identity ?? account.label ?? account.name;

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
