<script lang="ts">
  import BellRing from '@lucide/svelte/icons/bell-ring';
  import type { Account, Agent, AgentConfigFields } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import AccountPicker from '../molecules/AccountPicker.svelte';
  import AgentStatusDot from '../molecules/AgentStatusDot.svelte';
  import EditableTitle from '../molecules/EditableTitle.svelte';

  interface Props {
    agent: Agent;
    accounts: readonly Account[];
    /** The chat has turns, so an account change rereads all of it. */
    warnReread: boolean;
    /** A permission request is waiting for the user. */
    attention: boolean;
    /** `preview`: read-only, for board previews on small screens. */
    variant: 'window' | 'fullscreen' | 'preview';
    /** Attached to the header element, e.g. the window's drag handle. */
    attach?: Attachment<HTMLElement> | undefined;
    /** Before the title: a grip or a back button. */
    leading?: Snippet | undefined;
    /** At the end: a close button. */
    trailing?: Snippet | undefined;
    onConfigure?: (patch: Partial<AgentConfigFields>) => void;
  }

  let {
    agent,
    accounts,
    warnReread,
    attention,
    variant,
    attach,
    leading,
    trailing,
    onConfigure,
  }: Props = $props();

  /** Header width (unscaled px) below which the header's chips are icons only. */
  const NARROW = 560;

  let width = $state(NARROW);
</script>

<header class="header {variant}" class:attention bind:clientWidth={width} {@attach attach}>
  {@render leading?.()}
  <span class="title" data-drag-ignore={variant === 'preview' ? undefined : ''}>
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
  <AgentStatusDot status={agent.status} />
  {#if attention && variant !== 'fullscreen'}
    <span class="attention-badge" title="Waiting for your approval">
      <Icon icon={BellRing} size={13} />
      {#if width >= NARROW}<span>Needs approval</span>{/if}
    </span>
  {/if}
  {#if variant !== 'preview'}
    <span class="account">
      <AccountPicker
        account={agent.account}
        {accounts}
        {warnReread}
        compact={width < NARROW}
        onChange={(account: string | null) => {
          onConfigure?.({ account });
        }}
      />
    </span>
  {/if}
  {@render trailing?.()}
</header>

<style>
  .header {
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

  .header.window,
  .header.preview {
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .header.fullscreen {
    height: var(--topbar-height);
    padding: 0 var(--space-2) 0 var(--space-1);
  }

  .header.attention {
    background: var(--color-accent-soft);
    animation: attention 2s var(--ease-out) infinite;
  }

  @keyframes attention {
    50% {
      background: transparent;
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

  .attention-badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex: none;
    padding: 0 var(--space-1);
    color: var(--color-accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .account {
    display: inline-flex;
    flex: none;
    margin-left: auto;
  }

  @media (prefers-reduced-motion: reduce) {
    .header.attention {
      animation: none;
    }
  }
</style>
