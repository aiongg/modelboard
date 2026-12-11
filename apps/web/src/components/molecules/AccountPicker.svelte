<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import UserRound from '@lucide/svelte/icons/user-round';
  import type { Account } from '@modelboard/shared';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import type { PlanUsage } from '../types.ts';
  import QuotaDetails from './QuotaDetails.svelte';

  interface Props {
    /** Null: the agent uses whichever account is active. */
    account: string | null;
    accounts: readonly Account[];
    /** Plan usage of an account (`null`: the active one), from any machine. */
    planUsage?: ((account: string | null) => PlanUsage | null) | undefined;
    /** The list opened: read plan usage if it is old. */
    onOpen?: (() => void) | undefined;
    /** The chat has turns, so a change rereads all of it. */
    warnReread: boolean;
    /** Icon only, for narrow headers; the name is in the tooltip. */
    compact?: boolean;
    onChange: (account: string | null) => void;
  }

  let {
    account,
    accounts,
    planUsage = () => null,
    onOpen,
    warnReread,
    compact = false,
    onChange,
  }: Props = $props();

  let open = $state(false);
  /** The time the list was opened, for reset times and reading ages. */
  let now = $state(Date.now());
  let anchor = $state<HTMLElement>();

  const active = $derived(accounts.find((a) => a.active));
  const label = $derived(
    account === null
      ? (active?.label ?? 'Default')
      : (accounts.find((a) => a.name === account)?.label ?? account),
  );
  const choices = $derived<
    { value: string | null; label: string; detail: string | null; signedOut: boolean }[]
  >([
    { value: null, label: 'Active account', detail: active?.label ?? null, signedOut: false },
    ...accounts.map((a) => ({
      value: a.name,
      label: a.label,
      detail: a.identity,
      signedOut: a.signedIn === false,
    })),
  ]);

  function pick(value: string | null) {
    open = false;
    if (value !== account) onChange(value);
  }
</script>

<span class="picker" data-drag-ignore data-pan-ignore>
  <span class="anchor" bind:this={anchor}>
    <ChipButton
      pressed={open}
      aria-haspopup="dialog"
      title="Claude account: {label}"
      aria-label="Claude account: {label}"
      onclick={() => {
        open = !open;
        if (open) {
          now = Date.now();
          onOpen?.();
        }
      }}
    >
      <Icon icon={UserRound} size={12} />
      {#if !compact}<span class="text">{label}</span>{/if}
      <Icon icon={ChevronDown} size={12} />
    </ChipButton>
  </span>
  <Popover
    {open}
    {anchor}
    align="end"
    width="300px"
    label="Claude account"
    onClose={() => {
      open = false;
    }}
  >
    <div class="body">
      <ul class="list">
        {#each choices as choice (choice.value ?? '')}
          {@const usage = planUsage(choice.value)}
          <li>
            <button
              type="button"
              class="option"
              aria-pressed={choice.value === account}
              onclick={() => {
                pick(choice.value);
              }}
            >
              <span class="labels">
                <span>{choice.label}</span>
                {#if choice.detail}<span class="detail">{choice.detail}</span>{/if}
                {#if choice.signedOut}<span class="signed-out">Not signed in here</span>{/if}
                {#if usage}<QuotaDetails {usage} {now} compact />{/if}
              </span>
              {#if choice.value === account}<Icon icon={Check} size={14} />{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if warnReread}
        <p class="warning">Switching rereads the whole chat and rebuilds the prompt cache.</p>
      {/if}
    </div>
  </Popover>
</span>

<style>
  .picker {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }

  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .text {
    overflow: hidden;
    max-width: 10em;
    text-overflow: ellipsis;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2);
    overflow-y: auto;
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    width: 100%;
    min-height: max(var(--control-size-sm), var(--touch-min, 0px));
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .option:hover {
    background: var(--color-surface-hover);
  }

  .option[aria-pressed='true'] {
    color: var(--color-accent);
  }

  .labels {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .detail {
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
  }

  .signed-out {
    color: var(--color-warning);
    font-size: var(--text-xs);
  }

  .warning {
    margin: var(--space-1) var(--space-2) 0;
    color: var(--color-warning);
    font-size: var(--text-xs);
    line-height: 1.4;
  }
</style>
