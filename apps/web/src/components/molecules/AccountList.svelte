<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import { accountChoices, type PickerAccount } from '../../lib/core/accounts.ts';
  import Icon from '../atoms/Icon.svelte';
  import type { PlanUsage } from '../types.ts';
  import QuotaDetails from './QuotaDetails.svelte';

  interface Props {
    /** Null: the agent uses whichever account is active. */
    account: string | null;
    accounts: readonly PickerAccount[];
    /** Plan usage of an account (`null`: the active one), from any machine. */
    planUsage?: ((account: string | null) => PlanUsage | null) | undefined;
    /** Why no account can be picked now, e.g. "m2 is offline": shown instead of the list. */
    blocked?: string | null | undefined;
    /** Offer "Active account"; off, only named accounts are listed while there are any. */
    followActive?: boolean;
    /** An account was picked, the current one included. */
    onPick: (account: string | null) => void;
  }

  let {
    account,
    accounts,
    planUsage = () => null,
    blocked = null,
    followActive = true,
    onPick,
  }: Props = $props();

  /** The list shows inside menus, so it mounts as it opens: reset times count from then. */
  const now = Date.now();
  const headingId = $props.id();
  const choices = $derived(accountChoices(accounts, followActive));
</script>

<div class="accounts">
  <p class="heading" id={headingId}>Claude account</p>
  {#if blocked !== null}
    <p class="blocked">{blocked}</p>
  {:else}
    <ul class="list" aria-labelledby={headingId}>
      {#each choices as choice (choice.key)}
        {@const usage = planUsage(choice.value)}
        <li>
          <button
            type="button"
            class="option"
            aria-pressed={!choice.unavailable && choice.value === account}
            disabled={choice.unavailable}
            onclick={() => {
              onPick(choice.value);
            }}
          >
            <span class="labels">
              <span>{choice.label}</span>
              {#if choice.detail}<span class="detail">{choice.detail}</span>{/if}
              {#if choice.note}<span class="signed-out">{choice.note}</span>{/if}
              {#if usage && choice.showUsage}<QuotaDetails {usage} {now} compact />{/if}
            </span>
            {#if !choice.unavailable && choice.value === account}<Icon
                icon={Check}
                size={14}
              />{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .accounts {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .heading {
    margin: 0;
    padding: var(--space-1) var(--space-2) 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .blocked {
    margin: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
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

  .option:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .option:disabled:hover {
    background: transparent;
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
</style>
