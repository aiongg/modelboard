<script lang="ts">
  import BellRing from '@lucide/svelte/icons/bell-ring';
  import type { Account, Agent, AgentConfigFields, ModelOption } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Icon from '../atoms/Icon.svelte';
  import AccountPicker from '../molecules/AccountPicker.svelte';
  import AgentStatusDot from '../molecules/AgentStatusDot.svelte';
  import EditableTitle from '../molecules/EditableTitle.svelte';
  import ModelEffortPicker from '../molecules/ModelEffortPicker.svelte';
  import UsageBadge from '../molecules/UsageBadge.svelte';

  interface Props {
    agent: Agent;
    models: readonly ModelOption[];
    accounts: readonly Account[];
    /** The chat has turns, so a model or account change rereads all of it. */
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
    models,
    accounts,
    warnReread,
    attention,
    variant,
    attach,
    leading,
    trailing,
    onConfigure,
  }: Props = $props();

  /** Header widths (unscaled px) below which the chips get shorter. */
  const NARROW = 560;
  const TIGHT = 440;
  /** Below this even the chips shrink; above it only the title gives way. */
  const SQUEEZED = 380;

  let width = $state(NARROW);

  const modelName = $derived(models.find((m) => m.id === agent.model)?.displayName ?? agent.model);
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
  <span class="chips" class:squeezed={width < SQUEEZED}>
    {#if variant === 'preview'}
      <span class="model">{modelName} · {agent.effort}</span>
    {:else}
      <ModelEffortPicker
        model={agent.model}
        effort={agent.effort}
        {models}
        {warnReread}
        compact={width < NARROW}
        onChange={(patch: Partial<AgentConfigFields>) => {
          onConfigure?.(patch);
        }}
      />
      {#if width >= TIGHT}
        <AccountPicker
          account={agent.account}
          {accounts}
          {warnReread}
          compact={width < NARROW}
          onChange={(account: string | null) => {
            onConfigure?.({ account });
          }}
        />
      {/if}
    {/if}
    <UsageBadge
      lastActivityAt={agent.lastActivityAt}
      usage={agent.usage}
      context={agent.context}
      interactive={variant !== 'preview'}
      short={width < NARROW}
    />
  </span>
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

  /* The title gives way first, then the chips. */
  .title {
    display: inline-flex;
    flex: 0 100 auto;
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

  .chips {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-1);
    flex: 1 0 auto;
    min-width: 0;
    margin-left: auto;
  }

  .chips.squeezed {
    flex-shrink: 1;
  }

  .model {
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .header.attention {
      animation: none;
    }
  }
</style>
