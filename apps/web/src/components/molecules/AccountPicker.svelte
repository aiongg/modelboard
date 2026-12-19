<script lang="ts">
  import type { Account } from '@modelboard/shared';
  import UserRound from '@lucide/svelte/icons/user-round';
  import { accountLabel } from '../../lib/core/accounts.ts';
  import IconButton from '../atoms/IconButton.svelte';
  import Popover from '../atoms/Popover.svelte';
  import AccountList from './AccountList.svelte';

  /** An account icon opening the machine's accounts; its tooltip names the account a new agent starts on. */
  interface Props {
    /** Null: the machine's active account (only when it lists no accounts). */
    account: string | null;
    accounts: readonly Account[];
    /** Why the account can't be chosen now, e.g. "m2 is offline": the button is disabled. */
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
    <IconButton
      icon={UserRound}
      label="Claude account: {label}{blocked === null ? '' : ` (${blocked})`}"
      title="Claude account: {label}{blocked === null ? '' : ` (${blocked})`}"
      size="sm"
      active={open}
      disabled={blocked !== null}
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={() => {
        open = !open;
      }}
    />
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

  /* The menu spans the row the button is in. */
  @media (max-width: 600px) {
    .picker {
      position: static;
    }
  }

  .anchor {
    display: inline-flex;
    min-width: 0;
  }

  .body {
    padding: var(--space-2);
    overflow-y: auto;
  }
</style>
