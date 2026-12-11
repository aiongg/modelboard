<script lang="ts">
  import type {
    Account,
    Effort,
    ModelOption,
    Settings,
    UpdateSettingsPatch,
  } from '@modelboard/shared';
  import { formatTokens } from '../../lib/core/usage.ts';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    accounts: readonly Account[];
    models: readonly ModelOption[];
    /** Last load or save failure. */
    error: string | null;
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, accounts, models, error, onChange }: Props = $props();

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

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }
</style>
