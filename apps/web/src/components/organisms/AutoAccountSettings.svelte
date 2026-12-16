<script lang="ts">
  import type { Settings, UpdateSettingsPatch } from '@modelboard/shared';

  interface Props {
    settings: Settings;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, onChange }: Props = $props();

  type Field = 'newChatFullPercent' | 'chatFullPercent' | 'handoffAboveTokens';

  /** The stored value as the field shows it: the token size in thousands. */
  const shown = (field: Field): string =>
    String(field === 'handoffAboveTokens' ? settings[field] / 1000 : settings[field]);

  let drafts = $state<Record<Field, string>>({
    newChatFullPercent: '',
    chatFullPercent: '',
    handoffAboveTokens: '',
  });
  let editing: Field | null = null;
  $effect.pre(() => {
    for (const field of Object.keys(drafts) as Field[]) {
      if (editing !== field) drafts[field] = shown(field);
    }
  });

  /** Saves a whole number in range; anything else goes back to the stored value. */
  function commit(field: Field) {
    editing = null;
    const text = drafts[field].trim();
    const value = /^\d+$/.test(text) ? Number(text) : null;
    const max = field === 'handoffAboveTokens' ? Infinity : 100;
    const min = field === 'handoffAboveTokens' ? 0 : 1;
    if (value === null || value < min || value > max) {
      drafts[field] = shown(field);
      return;
    }
    const stored = field === 'handoffAboveTokens' ? value * 1000 : value;
    if (stored !== settings[field]) onChange({ [field]: stored });
  }

  const fields: readonly { field: Field; label: string; max: number }[] = [
    { field: 'newChatFullPercent', label: 'New chats skip an account at (%)', max: 100 },
    { field: 'chatFullPercent', label: 'Chats move off an account at (%)', max: 100 },
    { field: 'handoffAboveTokens', label: 'Start fresh above (k tokens)', max: 100_000 },
  ];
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
  {#each fields as { field, label, max } (field)}
    <div class="field">
      <label class="label" for={`auto-account-${field}`}>{label}</label>
      <input
        id={`auto-account-${field}`}
        class="number"
        type="number"
        inputmode="numeric"
        min={field === 'handoffAboveTokens' ? 0 : 1}
        {max}
        step="1"
        disabled={!settings.autoAccount}
        bind:value={drafts[field]}
        onfocus={() => {
          editing = field;
        }}
        onblur={() => {
          commit(field);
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
