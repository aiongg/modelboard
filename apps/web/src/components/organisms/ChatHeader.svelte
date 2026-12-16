<script lang="ts">
  import CircleUserRound from '@lucide/svelte/icons/circle-user-round';
  import { sameAccount } from '@modelboard/shared';
  import type { Agent, AgentConfigFields } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { accountLabel, type PickerAccount } from '../../lib/core/accounts.ts';
  import { chatState, chatStateLabel } from '../../lib/core/statusState.ts';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import type { AgentActivity } from '../../lib/core/agentStatus.ts';
  import type { PlanUsage } from '../types.ts';
  import AccountList from '../molecules/AccountList.svelte';
  import EditableTitle from '../molecules/EditableTitle.svelte';
  import OverflowMenu from '../molecules/OverflowMenu.svelte';

  interface Props {
    agent: Agent;
    accounts: readonly PickerAccount[];
    /** Why no account can be picked now, e.g. "m2 is offline". */
    accountsBlocked?: string | null | undefined;
    /** Plan usage of an account, shown in the menu's account list. */
    planUsage?: ((account: string | null) => PlanUsage | null) | undefined;
    onNeedQuota?: (() => void) | undefined;
    /** What the agent is doing, as the user should see it at a glance. */
    activity: AgentActivity;
    /** `preview`: read-only, for board previews on small screens. */
    variant: 'window' | 'fullscreen' | 'preview';
    /** The menu opens as a bottom sheet: the compact layout. */
    sheet?: boolean;
    /** Attached to the header element, e.g. the window's drag handle. */
    attach?: Attachment<HTMLElement> | undefined;
    /** Before the title: a grip or a back button. */
    leading?: Snippet | undefined;
    /** After the menu, at the end: a close button. */
    trailing?: Snippet | undefined;
    onConfigure?: (patch: Partial<AgentConfigFields>) => void;
  }

  let {
    agent,
    accounts,
    accountsBlocked = null,
    planUsage,
    onNeedQuota,
    activity,
    variant,
    sheet = false,
    attach,
    leading,
    trailing,
    onConfigure,
  }: Props = $props();

  const accountDetail = $derived(
    agent.freshStart === null
      ? accountLabel(accounts, agent.account)
      : `${accountLabel(accounts, agent.account)}, ${agent.freshStart.handOff ? 'hands off first' : 'starts fresh next time'}`,
  );
</script>

{#snippet accountStep(close: () => void)}
  <AccountList
    account={agent.account}
    {accounts}
    {planUsage}
    blocked={accountsBlocked}
    onPick={(account: string | null) => {
      close();
      if (!sameAccount(accounts, account, agent.account)) onConfigure?.({ account });
    }}
  />
{/snippet}

<header class="header {variant} {activity}" {@attach attach}>
  {@render leading?.()}
  <span class="title">
    {#if variant === 'preview'}
      <span class="static-title">{agent.title}</span>
    {:else}
      <EditableTitle
        title={agent.title}
        onRename={(title: string) => {
          onConfigure?.({ title });
        }}
      />
    {/if}
  </span>
  <StatusIcon state={chatState(agent)} label={chatStateLabel(agent)} />
  {#if variant !== 'preview'}
    <span class="menu">
      <OverflowMenu
        label="Chat options"
        {sheet}
        onOpen={onNeedQuota}
        rows={[
          {
            id: 'accounts',
            label: 'Accounts',
            icon: CircleUserRound,
            detail: accountDetail,
            submenu: accountStep,
          },
        ]}
      />
    </span>
  {/if}
  {@render trailing?.()}
</header>

<style>
  .header {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    min-width: 0;
    height: var(--window-header-height);
    padding: 0 var(--space-1) 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
    transition: background-color var(--duration-medium) var(--ease-out);
  }

  .header.window {
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .header.fullscreen {
    --touch-min: 48px;
    /* The targets, plus the border. */
    height: calc(var(--touch-min) + 1px);
    padding: 0 var(--space-2) 0 var(--space-1);
  }

  .header.waiting {
    background: var(--color-warning-soft);
    animation: attention 2s var(--ease-out) infinite;
  }

  @keyframes attention {
    50% {
      background: transparent;
    }
  }

  /* Working: a highlight sweeps along the header's bottom edge. */
  .header.working::after {
    content: '';
    position: absolute;
    right: 0;
    bottom: -1px;
    left: 0;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--color-busy), transparent) no-repeat
      var(--color-busy-soft);
    background-size: 35% 100%;
    animation: sweep 1.6s linear infinite;
  }

  @keyframes sweep {
    from {
      background-position: -60% 0;
    }
    to {
      background-position: 160% 0;
    }
  }

  /* Only the title gives way. */
  .title {
    display: inline-flex;
    flex: 0 1 auto;
    min-width: 48px;
    overflow: hidden;
  }

  .static-title {
    overflow: hidden;
    padding: 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu {
    display: inline-flex;
    flex: none;
    margin-left: auto;
  }

  @media (prefers-reduced-motion: reduce) {
    .header.waiting,
    .header.working::after {
      animation: none;
    }

    .header.working::after {
      background: var(--color-busy);
    }
  }
</style>
