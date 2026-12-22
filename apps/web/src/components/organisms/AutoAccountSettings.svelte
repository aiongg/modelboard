<script lang="ts">
  import type { Settings, UpdateSettingsPatch } from '@modelboard/shared';

  interface Props {
    settings: Settings;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, onChange }: Props = $props();

  type Field = 'newChatFullPercent' | 'chatFullPercent' | 'handoffAboveTokens';

  /** Each field's range, and how many stored units one of its own is: tokens show in thousands. */
  const fields: readonly {
    field: Field;
    label: string;
    min: number;
    max: number;
    unit: number;
  }[] = [
    {
      field: 'newChatFullPercent',
      label: 'New chats skip an account at (%)',
      min: 1,
      max: 100,
      unit: 1,
    },
    {
      field: 'chatFullPercent',
      label: 'Chats move off an account at (%)',
      min: 1,
      max: 100,
      unit: 1,
    },
    {
      field: 'handoffAboveTokens',
      label: 'Start fresh above (k tokens)',
      min: 0,
      max: 100_000,
      unit: 1000,
    },
  ];

  /** What the fields hold: a number input binds null when it is empty or not a number. */
  let drafts = $state<Record<Field, number | null>>({
    newChatFullPercent: null,
    chatFullPercent: null,
    handoffAboveTokens: null,
  });
  let editing: Field | null = null;
  $effect.pre(() => {
    for (const { field, unit } of fields) {
      const stored = settings[field] / unit;
      if (editing !== field) drafts[field] = stored;
    }
  });

  /** Saves a whole number in range; anything else goes back to the stored value. */
  function commit({ field, min, max, unit }: (typeof fields)[number], input: HTMLInputElement) {
    editing = null;
    const value = drafts[field];
    if (value === null || !Number.isInteger(value) || value < min || value > max) {
      drafts[field] = settings[field] / unit;
      // The draft of text that is no number is null already, so write the field itself.
      input.value = String(settings[field] / unit);
      return;
    }
    if (value * unit !== settings[field]) onChange({ [field]: value * unit });
  }
</script>

<div class="settings">
  <label class="check">
    <input
      type="checkbox"
      role="switch"
      checked={settings.autoAccount}
      onchange={(event) => {
        onChange({ autoAccount: event.currentTarget.checked });
      }}
    />
    Choose the account automatically
  </label>
  <p class="hint">
    Uses the account whose weekly limit resets soonest until it is nearly full, then the next one,
    and moves chats over.
  </p>
  {#each fields as spec (spec.field)}
    {@const { field, label, min, max } = spec}
    <div class="field">
      <label class="label" for={`auto-account-${field}`}>{label}</label>
      <input
        id={`auto-account-${field}`}
        class="number"
        type="number"
        inputmode="numeric"
        {min}
        {max}
        step="1"
        disabled={!settings.autoAccount}
        bind:value={drafts[field]}
        onfocus={() => {
          editing = field;
        }}
        onblur={(event) => {
          commit(spec, event.currentTarget);
        }}
        onkeydown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </div>
  {/each}
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }

  .hint {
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

  .number {
    width: 8rem;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    /* 16px keeps iOS from zooming in on focus. */
    font-size: max(16px, var(--text-sm));
  }
</style>
