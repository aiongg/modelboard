<script lang="ts">
  import type {
    Account,
    Effort,
    ModelOption,
    Settings,
    UpdateSettingsPatch,
  } from '@modelboard/shared';
  import { DEFAULT_HANDOFF_INSTRUCTION, HANDOFF_INSTRUCTION_MAX } from '@modelboard/shared';
  import type { RetentionWarning } from '../../lib/core/retention.ts';
  import { formatTokens } from '../../lib/core/usage.ts';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    accounts: readonly Account[];
    models: readonly ModelOption[];
    /** Last load or save failure. */
    error: string | null;
    /** Config directories where Claude Code deletes chat history early. */
    retentionWarnings?: readonly RetentionWarning[];
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, accounts, models, error, retentionWarnings = [], onChange }: Props = $props();

  /** Option value for "no default account". */
  const ACTIVE_ACCOUNT = '';

  const activeAccount = $derived(accounts.find((a) => a.active));
  const accountOptions = $derived<SelectOption[]>([
    {
      value: ACTIVE_ACCOUNT,
      label: activeAccount ? `Active account (${activeAccount.label})` : 'Active account',
    },
    ...accounts.map((a) => ({
      value: a.name,
      label: a.identity ? `${a.label} · ${a.identity}` : a.label,
    })),
  ]);

  const model = $derived(models.find((m) => m.id === settings.defaultModel));
  const modelOptions = $derived<SelectOption[]>([
    ...models.map((m) => ({ value: m.id, label: m.displayName })),
    ...(model ? [] : [{ value: settings.defaultModel, label: settings.defaultModel }]),
  ]);
  const efforts = $derived<readonly Effort[]>(model?.efforts ?? [settings.defaultEffort]);
  const effortOptions = $derived<SelectOption[]>(efforts.map((e) => ({ value: e, label: e })));

  const IDLE_MINUTES = [5, 15, 30, 55, 60, 120, 240];
  const CONTEXT_TOKENS = [50_000, 100_000, 150_000, 200_000, 300_000, 500_000, 800_000];

  /** The choices, plus the stored value when it is none of them. */
  const withCurrent = (values: readonly number[], current: number): number[] =>
    values.includes(current) ? [...values] : [...values, current].sort((a, b) => a - b);

  const idleOptions = $derived<SelectOption[]>(
    withCurrent(IDLE_MINUTES, settings.coldAfterMinutes).map((m) => ({
      value: String(m),
      label: `${String(m)} min`,
    })),
  );
  const contextOptions = $derived<SelectOption[]>(
    withCurrent(CONTEXT_TOKENS, settings.coldContextTokens).map((n) => ({
      value: String(n),
      label: `${formatTokens(n)} tokens`,
    })),
  );

  const HANDOFF_MINUTES = [15, 30, 40, 45, 50];
  const HANDOFF_OFF = 'off';
  const handoffOptions = $derived<SelectOption[]>([
    { value: HANDOFF_OFF, label: 'Off' },
    ...withCurrent(HANDOFF_MINUTES, settings.handoffAfterMinutes).map((m) => ({
      value: String(m),
      label: `After ${String(m)} min idle`,
    })),
  ]);

  /** The instruction as typed; saved after a pause in typing and when the field is left. */
  let instruction = $state('');
  let editing = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  $effect.pre(() => {
    const stored = settings.handoffInstruction;
    if (!editing) instruction = stored;
  });

  function saveInstruction() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (instruction !== settings.handoffInstruction) {
      onChange({ handoffInstruction: instruction });
    }
  }

  // Closing the panel saves what was typed.
  $effect(() => () => {
    saveInstruction();
  });

  function changeModel(id: string) {
    const next = models.find((m) => m.id === id);
    const effortFits = next?.efforts.includes(settings.defaultEffort) ?? true;
    onChange({
      defaultModel: id,
      ...(!effortFits && next && { defaultEffort: next.defaultEffort }),
    });
  }
</script>

<section class="settings" aria-labelledby="settings-title">
  <h2 id="settings-title" class="title">Settings</h2>
  <p class="intro">Defaults for new agents.</p>
  <SelectField
    id="settings-account"
    label="Account"
    value={settings.defaultAccount ?? ACTIVE_ACCOUNT}
    options={accountOptions}
    onChange={(value: string) => {
      onChange({ defaultAccount: value === ACTIVE_ACCOUNT ? null : value });
    }}
  />
  <SelectField
    id="settings-model"
    label="Model"
    value={settings.defaultModel}
    options={modelOptions}
    onChange={changeModel}
  />
  <SelectField
    id="settings-effort"
    label="Effort"
    value={settings.defaultEffort}
    options={effortOptions}
    onChange={(value: string) => {
      const effort = efforts.find((e) => e === value);
      if (effort) onChange({ defaultEffort: effort });
    }}
  />
  <h3 class="subtitle">Idle chats</h3>
  <p class="intro">
    A message to a chat idle this long, with at least this much context, rereads all of it. Such a
    chat asks first and offers to pick up in a new chat.
  </p>
  <SelectField
    id="settings-cold-after"
    label="Idle for"
    value={String(settings.coldAfterMinutes)}
    options={idleOptions}
    onChange={(value: string) => {
      onChange({ coldAfterMinutes: Number(value) });
    }}
  />
  <SelectField
    id="settings-cold-context"
    label="Context of at least"
    value={String(settings.coldContextTokens)}
    options={contextOptions}
    onChange={(value: string) => {
      onChange({ coldContextTokens: Number(value) });
    }}
  />
  <h3 class="subtitle">Automatic handoff</h3>
  <p class="intro">
    A chat with at least this much context gets one turn, while its cache is still warm, that asks
    its agent for a handoff. Picking up in a new chat then starts from that reply.
  </p>
  <SelectField
    id="settings-handoff-after"
    label="Ask for a handoff"
    value={settings.autoHandoff ? String(settings.handoffAfterMinutes) : HANDOFF_OFF}
    options={handoffOptions}
    onChange={(value: string) => {
      onChange(
        value === HANDOFF_OFF
          ? { autoHandoff: false }
          : { autoHandoff: true, handoffAfterMinutes: Number(value) },
      );
    }}
  />
  {#if settings.autoHandoff && settings.handoffAfterMinutes >= settings.coldAfterMinutes}
    <p class="intro">
      Never runs: choose less than the {String(settings.coldAfterMinutes)} min after which the cache expires.
    </p>
  {/if}
  <div class="field">
    <label class="label" for="settings-handoff-instruction">Instruction</label>
    <textarea
      id="settings-handoff-instruction"
      class="instruction"
      rows="4"
      maxlength={HANDOFF_INSTRUCTION_MAX}
      placeholder={DEFAULT_HANDOFF_INSTRUCTION}
      bind:value={instruction}
      onfocus={() => {
        editing = true;
      }}
      oninput={() => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(saveInstruction, 1_000);
      }}
      onblur={() => {
        editing = false;
        saveInstruction();
      }}></textarea>
    <p class="hint">
      Leave it empty for the built-in instruction shown. A slash command of your own works too; its
      reply is the handoff.
    </p>
  </div>
  {#if retentionWarnings.length > 0}
    <h3 class="subtitle">Chat history</h3>
    {#each retentionWarnings as warning (warning.account)}
      <p class="warning" role="status">
        {warning.label}:
        {#if warning.persisted}
          Claude Code deletes chats older than {String(warning.days)}
          {warning.days === 1 ? 'day' : 'days'}.
        {:else}
          Claude Code does not keep chats.
        {/if}
        Set <code>cleanupPeriodDays</code> in {warning.account === null
          ? 'the default'
          : 'that account’s'} settings.json to keep them longer.
      </p>
    {/each}
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .title {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .subtitle {
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .intro {
    margin: calc(var(--space-2) * -1) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .instruction {
    width: 100%;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    resize: vertical;
  }

  .instruction::placeholder {
    color: var(--color-ink-muted);
  }

  .hint {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .warning {
    margin: 0;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-warning-soft);
    font-size: var(--text-xs);
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }
</style>
