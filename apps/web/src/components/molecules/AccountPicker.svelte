<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import UserRound from '@lucide/svelte/icons/user-round';
  import type { Account } from '@modelboard/shared';
  import { accountLabel } from '../../lib/core/accounts.ts';
  import ChipButton from '../atoms/ChipButton.svelte';
  import Icon from '../atoms/Icon.svelte';
  import Popover from '../atoms/Popover.svelte';
  import AccountList from './AccountList.svelte';

  /** A chip naming the Claude account a new agent starts on, opening the machine's accounts. */
  interface Props {
    /** Null: the machine's active account (only when it lists no accounts). */
    account: string | null;
    accounts: readonly Account[];
    /** Why the account can't be chosen now, e.g. "m2 is offline": the chip is disabled. */
    blocked?: string | null | undefined;
    onChange: (account: string | null) => void;
  }

  let { account, accounts, blocked = null, onChange }: Props = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement>();

  const label = $derived(accountLabel(accounts, account) || 'Active account');
</script>

<span class="picker" data-drag-ignore data-pan-ignore>
  <span class="anchor" bind:this={anchor}>
    <ChipButton
      pressed={open}
      disabled={blocked !== null}
      aria-haspopup="dialog"
      title="Claude account: {label}{blocked === null ? '' : ` (${blocked})`}"
      aria-label="Claude account: {label}{blocked === null ? '' : ` (${blocked})`}"
      onclick={() => {
        open = !open;
      }}
    >
      <Icon icon={UserRound} size={12} />
      <span class="text">{label}</span>
      <Icon icon={ChevronDown} size={12} />
    </ChipButton>
  </span>
  <Popover
    {open}
    {anchor}
    above
    width="260px"
    label="Claude account"
    onClose={() => {
      open = false;
    }}
  >
    <div class="body">
      <AccountList
        {account}
        {accounts}
        followActive={false}
        onPick={(next: string | null) => {
          open = false;
          if (next !== account) onChange(next);
        }}
      />
    </div>
  </Popover>
</span>

<style>
  .picker {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }

  /* The menu spans the row the chip is in. */
  @media (max-width: 600px) {
    .picker {
      position: static;
    }
  }

  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .text {
    max-width: 10ch;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .body {
    padding: var(--space-2);
    overflow-y: auto;
  }
</style>
