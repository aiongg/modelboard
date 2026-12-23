<script lang="ts">
  import type { Settings, UpdateSettingsPatch } from '@modelboard/shared';
  import {
    DEFAULT_HANDOFF_INSTRUCTION,
    HANDOFF_INSTRUCTION_MAX,
    HANDOFF_LIMIT_TOKENS,
    HANDOFF_REMINDER_STEP,
  } from '@modelboard/shared';
  import { formatTokens } from '../../lib/core/usage.ts';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, onChange }: Props = $props();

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

  const REMIND_TOKENS = [100_000, 150_000, 200_000, 250_000, 300_000, 400_000, 500_000];
  const REMIND_OFF = 'off';
  const remindOptions = $derived<SelectOption[]>([
    { value: REMIND_OFF, label: 'Off' },
    ...(settings.remindBusyAboveTokens === null
      ? REMIND_TOKENS
      : withCurrent(REMIND_TOKENS, settings.remindBusyAboveTokens)
    ).map((n) => ({ value: String(n), label: `At ${formatTokens(n)} tokens` })),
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

  // Leaving the section saves what was typed.
  $effect(() => () => {
    saveInstruction();
  });
</script>

<div class="settings">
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
  <SelectField
    id="settings-remind-busy"
    label="Remind busy agents"
    value={settings.remindBusyAboveTokens === null
      ? REMIND_OFF
      : String(settings.remindBusyAboveTokens)}
    options={remindOptions}
    onChange={(value: string) => {
      onChange({ remindBusyAboveTokens: value === REMIND_OFF ? null : Number(value) });
    }}
  />
  <p class="hint">
    An agent at work with this much context is asked to wrap up and hand off, again every {formatTokens(
      HANDOFF_REMINDER_STEP,
    )} tokens.
  </p>
  <p class="hint">
    At {formatTokens(HANDOFF_LIMIT_TOKENS)} tokens every chat hands off at its next turn. This limit is
    fixed.
  </p>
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
      reply is the handoff. "Hand off" in a chat's usage panel sends this instruction as well.
    </p>
  </div>
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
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
</style>
