<script lang="ts">
  import type {
    Account,
    Effort,
    ModelOption,
    Settings,
    UpdateSettingsPatch,
  } from '@modelboard/shared';
  import { accountRefOf, accountTitle, findAccount } from '@modelboard/shared';
  import type { RetentionWarning } from '../../lib/core/retention.ts';
  import RetentionWarnings from '../molecules/RetentionWarnings.svelte';
  import SelectField from '../molecules/SelectField.svelte';
  import type { SelectOption } from '../types.ts';

  interface Props {
    settings: Settings;
    accounts: readonly Account[];
    models: readonly ModelOption[];
    /** Config directories where Claude Code deletes chat history early. */
    retentionWarnings?: readonly RetentionWarning[];
    onChange: (patch: UpdateSettingsPatch) => void;
  }

  let { settings, accounts, models, retentionWarnings = [], onChange }: Props = $props();

  /** Option value for "no default account". */
  const ACTIVE_ACCOUNT = '';

  const activeAccount = $derived(accounts.find((a) => a.active));
  const accountOptions = $derived<SelectOption[]>([
    {
      value: ACTIVE_ACCOUNT,
      label: activeAccount ? `Active account (${accountTitle(activeAccount)})` : 'Active account',
    },
    ...accounts.map((a) => ({
      value: accountRefOf(a),
      label:
        a.label === a.name || a.identity === null
          ? accountTitle(a)
          : `${accountTitle(a)} · ${a.label}`,
    })),
  ]);

  /** The default's option, also when it is stored under another reference to the same login. */
  const accountValue = $derived.by(() => {
    if (settings.defaultAccount === null) return ACTIVE_ACCOUNT;
    const found = findAccount(accounts, settings.defaultAccount);
    return found === undefined ? settings.defaultAccount : accountRefOf(found);
  });

  const model = $derived(models.find((m) => m.id === settings.defaultModel));
  const modelOptions = $derived<SelectOption[]>([
    ...models.map((m) => ({ value: m.id, label: m.displayName })),
    ...(model ? [] : [{ value: settings.defaultModel, label: settings.defaultModel }]),
  ]);
  const efforts = $derived<readonly Effort[]>(model?.efforts ?? [settings.defaultEffort]);
  const effortOptions = $derived<SelectOption[]>(efforts.map((e) => ({ value: e, label: e })));

  function changeModel(id: string) {
    const next = models.find((m) => m.id === id);
    const effortFits = next?.efforts.includes(settings.defaultEffort) ?? true;
    onChange({
      defaultModel: id,
      ...(!effortFits && next && { defaultEffort: next.defaultEffort }),
    });
  }
</script>

<div class="settings">
  <SelectField
    id="settings-account"
    label="Account"
    disabled={settings.autoAccount}
    value={accountValue}
    options={accountOptions}
    onChange={(value: string) => {
      onChange({ defaultAccount: value === ACTIVE_ACCOUNT ? null : value });
    }}
  />
  {#if settings.autoAccount}<p class="hint">Chosen automatically</p>{/if}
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
  <RetentionWarnings warnings={retentionWarnings} />
</div>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .hint {
    margin: calc(var(--space-2) * -1) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }
</style>
