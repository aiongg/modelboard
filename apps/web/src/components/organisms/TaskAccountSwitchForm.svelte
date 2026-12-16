<script lang="ts">
  import type { AccountName, AccountSwitchPlan } from '@modelboard/shared';
  import type { PickerAccount } from '../../lib/core/accounts.ts';
  import { accountSwitchPreview, switchTargetLabel } from '../../lib/core/accountSwitch.ts';
  import Button from '../atoms/Button.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import AccountList from '../molecules/AccountList.svelte';

  /**
   * Moves the open chats of a task and its sub-tasks to another account: the target, the context
   * size above which a chat hands off, and what that would do, previewed by the server.
   */
  interface Props {
    /** The accounts of the machine the task's project is on. */
    accounts: readonly PickerAccount[];
    /** Why no account can be picked now, e.g. "m2 is offline". */
    blocked?: string | null | undefined;
    /** The settings' context size above which a moved chat starts fresh; the field starts there. */
    handoffAboveTokens: number;
    preview: (
      account: AccountName | null,
      handoffAboveTokens: number,
    ) => Promise<AccountSwitchPlan>;
    onApply: (
      account: AccountName | null,
      label: string,
      handoffAboveTokens: number,
      plan: AccountSwitchPlan,
    ) => void;
    onCancel: () => void;
  }

  let {
    accounts,
    blocked = null,
    handoffAboveTokens,
    preview,
    onApply,
    onCancel,
  }: Props = $props();

  const THRESHOLD_DEBOUNCE_MS = 400;
  const fieldId = $props.id();

  let account = $state<AccountName | null>(null);
  // svelte-ignore state_referenced_locally
  let thresholdK = $state(String(handoffAboveTokens / 1000));
  let loaded = $state.raw<{
    account: AccountName | null;
    tokens: number;
    plan: AccountSwitchPlan;
  } | null>(null);
  let failed = $state(false);

  const tokens = $derived(/^\d+$/.test(thresholdK.trim()) ? Number(thresholdK) * 1000 : null);
  const label = $derived(switchTargetLabel(accounts, account));
  /** The preview of what the form shows now; null while it loads. */
  const plan = $derived(
    loaded !== null && loaded.account === account && loaded.tokens === tokens ? loaded.plan : null,
  );
  const moving = $derived(
    plan === null ? 0 : plan.switch.length + plan.fresh.length + plan.handOff.length,
  );

  // A new account asks at once; typing in the threshold waits for a pause.
  let askedFor: AccountName | null | undefined;
  let seq = 0;
  $effect(() => {
    const target = account;
    const above = tokens;
    if (above === null) return;
    const delay = askedFor === target ? THRESHOLD_DEBOUNCE_MS : 0;
    askedFor = target;
    const ask = ++seq;
    const timer = setTimeout(() => {
      failed = false;
      void preview(target, above).then(
        (next) => {
          if (ask !== seq) return;
          loaded = { account: target, tokens: above, plan: next };
        },
        () => {
          if (ask === seq) failed = true;
        },
      );
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  });

  const status = $derived(
    tokens === null
      ? 'Enter a size in thousands of tokens.'
      : plan !== null
        ? accountSwitchPreview(plan, label)
        : failed
          ? "Couldn't count the open chats."
          : 'Counting the open chats…',
  );
</script>

<form
  class="switch-form"
  onsubmit={(event) => {
    event.preventDefault();
    if (plan !== null && tokens !== null && moving > 0) onApply(account, label, tokens, plan);
  }}
>
  <AccountList
    {account}
    {accounts}
    {blocked}
    onPick={(next: string | null) => {
      account = next;
    }}
  />
  <div class="field">
    <label for={fieldId}>Hand off chats above</label>
    <span class="size">
      <TextInput
        id={fieldId}
        bind:value={thresholdK}
        inputmode="numeric"
        autocomplete="off"
        onkeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape') onCancel();
        }}
      />
      <span class="unit">k tokens</span>
    </span>
  </div>
  <p class="preview" role="status">{status}</p>
  <div class="choices">
    <Button type="button" onclick={onCancel}>Cancel</Button>
    <Button type="submit" variant="primary" disabled={moving === 0}>Apply</Button>
  </div>
</form>

<style>
  .switch-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }

  .field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    font-size: var(--text-sm);
  }

  .size {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .size :global(input) {
    width: 5em;
    text-align: end;
  }

  .unit {
    color: var(--color-ink-muted);
    white-space: nowrap;
  }

  .preview {
    margin: 0;
    padding: 0 var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
