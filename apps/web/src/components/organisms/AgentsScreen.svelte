<script lang="ts">
  import type { AgentId } from '@modelboard/shared';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Attachment } from 'svelte/attachments';
  import { isOverlayOpen } from '../../lib/actions/keyboard.ts';
  import type { ContextGroupId } from '../../lib/core/activeAgents.ts';
  import ActivityTime from '../atoms/ActivityTime.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import Spinner from '../atoms/Spinner.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import NoticeBar from '../molecules/NoticeBar.svelte';
  import type { ActiveAgentGroupView, ActiveAgentView, ContextScaleLabel } from '../types.ts';

  interface Props {
    groups: readonly ActiveAgentGroupView[];
    scale: readonly ContextScaleLabel[];
    total: number;
    /** No list has arrived yet. */
    loading: boolean;
    /** Each row also shows its model and account. */
    details: boolean;
    onDetails: () => void;
    onFold: (id: ContextGroupId) => void;
    onOpen: (id: AgentId) => void;
    onHandOff: (id: AgentId) => void;
    /** The handoff just asked for, while it can be undone. */
    undo: { readonly key: string; readonly name: string } | null;
    onUndo: () => void;
    /** Where the list was scrolled to when the screen was last left. */
    scrollTop: number;
    onScroll: (top: number) => void;
    onClose: () => void;
  }

  let {
    groups,
    scale,
    total,
    loading,
    details,
    onDetails,
    onFold,
    onOpen,
    onHandOff,
    undo,
    onUndo,
    scrollTop,
    onScroll,
    onClose,
  }: Props = $props();

  // Only the place it was left at: later values come from this list's own scrolling.
  const startAt = (() => scrollTop)();
  const keepScroll: Attachment<HTMLElement> = (list) => {
    list.scrollTop = startAt;
  };

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || isOverlayOpen()) return;
    event.preventDefault();
    onClose();
  }

  const percent = (share: number): string => `${String(share * 100)}%`;

  const spoken = (agent: ActiveAgentView): string =>
    [
      agent.title,
      agent.size === null ? null : `${agent.size} context`,
      agent.stateText,
      agent.machine,
      agent.offline ? 'offline' : null,
    ]
      .filter((part) => part !== null)
      .join(', ');
</script>

<svelte:window onkeydown={onKeydown} />

<section class="screen" aria-label="Agents">
  <header class="header">
    <IconButton icon={ArrowLeft} label="Close agents" onclick={onClose} />
    <h1 class="title">
      Agents
      {#if !loading}<span class="total">{total}</span>{/if}
    </h1>
    {#if loading}<Spinner size={16} label="Loading agents" />{/if}
    <button type="button" class="details" aria-pressed={details} onclick={onDetails}>
      Details
    </button>
  </header>

  {#if groups.length > 0}
    <div class="scale" aria-hidden="true">
      <span class="head">Agent</span>
      <div class="marks">
        {#each scale as label (label.at)}
          <span
            class:first={label.at === 0}
            class:last={label.at === 1}
            style:left={percent(label.at)}
          >
            {label.text}
          </span>
        {/each}
      </div>
      <span class="head">State</span>
      <span class="head">{groups.some((g) => g.agents[0]?.machine) ? 'Computer' : ''}</span>
      <span class="head end">Last</span>
      <span class="head"></span>
    </div>
  {/if}

  <div
    class="body"
    {@attach keepScroll}
    onscroll={(event) => {
      onScroll(event.currentTarget.scrollTop);
    }}
  >
    {#if !loading && groups.length === 0}
      <p class="empty">No agent has worked in the last hour.</p>
    {/if}
    {#each groups as group (group.id)}
      <section aria-label={group.name}>
        <h2 class="heading">
          <button
            type="button"
            class="fold"
            aria-expanded={!group.folded}
            onclick={() => {
              onFold(group.id);
            }}
          >
            <span class="chevron"><Icon icon={ChevronRight} size={16} /></span>
            {#if group.id === 'over'}<Icon icon={TriangleAlert} size={16} />{/if}
            <span class="name">{group.name}</span>
            <span class="rule">{group.rule}</span>
            <span class="count">{group.agents.length}</span>
          </button>
        </h2>
        {#if !group.folded}
          <ul class="list">
            {#each group.agents as agent (agent.id)}
              {@render row(agent, group.id)}
            {/each}
          </ul>
        {/if}
      </section>
    {/each}
  </div>

  {#if undo}
    {#key undo.key}
      <NoticeBar
        text={`Asking for a handoff: ${undo.name}`}
        actionLabel="Undo"
        onAction={onUndo}
        onDismiss={() => undefined}
      />
    {/key}
  {/if}
</section>

{#snippet row(agent: ActiveAgentView, group: ContextGroupId)}
  <li
    class="agent {group}"
    class:single={!details && agent.window === null}
    class:offline={agent.offline}
  >
    <button
      type="button"
      class="open"
      aria-label="Open {spoken(agent)}"
      onclick={() => {
        onOpen(agent.id);
      }}
    ></button>
    <div class="who">
      <StatusIcon state={agent.state} label={agent.stateText} />
      {#if agent.projectKey !== null}
        <ProjectKey projectKey={agent.projectKey} color={agent.color} path={agent.path} />
      {/if}
      <span class="what">{agent.title}</span>
    </div>
    <div class="context">
      <div class="bar">
        <i class="fill" style:width={percent(agent.used)}></i>
        {#if agent.reminderAt !== null}
          <i class="mark" style:left={percent(agent.reminderAt)}></i>
        {/if}
        <i class="mark limit" style:left={percent(agent.limitAt)}></i>
      </div>
      <span class="size">{agent.size ?? '–'}</span>
    </div>
    <div class="info">
      <div class="line">
        <span class="state" class:asks={agent.state === 'asks'}>{agent.stateText}</span>
        <span class="where" class:none={agent.machine === null}>
          {agent.machine ?? ''}{agent.offline ? ' (offline)' : ''}
        </span>
        <span class="last">
          {#if agent.activeAt === null}now{:else}<ActivityTime at={agent.activeAt} />{/if}
        </span>
      </div>
      {#if details || agent.window !== null}
        <div class="extra">
          {[...(details ? [agent.model, agent.account] : []), agent.window ?? '']
            .filter((part) => part !== '')
            .join(' · ')}
        </div>
      {/if}
    </div>
    <div class="hand">
      {#if agent.handoff === 'offer' || agent.handoff === 'failed'}
        {#if agent.handoff === 'failed'}<span class="answer">Not sent</span>{/if}
        <button
          type="button"
          class="ask"
          aria-label="Hand off {agent.title}"
          onclick={() => {
            onHandOff(agent.id);
          }}
        >
          <span>Hand off</span>
        </button>
      {:else if agent.handoff !== null}
        <span class="answer">{agent.handoff === 'asked' ? 'Asked' : 'Handed off'}</span>
      {/if}
    </div>
  </li>
{/snippet}

<style>
  .screen {
    --row-height: var(--control-size);
    --columns: minmax(0, 1fr) 250px 130px 120px 48px 96px;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    width: 100%;
    max-width: 1080px;
    margin: 0 auto;
  }

  button {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    min-height: 56px;
    padding: 0 var(--space-2);
  }

  .title {
    flex: 1;
    margin: 0;
    font-size: 1.25rem;
    font-weight: var(--weight-medium);
  }

  .total {
    margin-left: var(--space-1);
    color: var(--color-ink-muted);
    font-weight: var(--weight-regular);
  }

  .details {
    min-height: var(--row-height);
    padding: 0 var(--space-3);
    border-radius: var(--radius-md);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .details:hover {
    background: var(--color-surface-hover);
  }

  .details[aria-pressed='true'] {
    background: var(--color-accent-soft);
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .scale {
    display: grid;
    grid-template-columns: var(--columns);
    flex: none;
    gap: var(--space-3);
    padding: 0 var(--space-4) var(--space-2);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .end {
    text-align: right;
  }

  .marks {
    position: relative;
    height: 1.4em;
    /* The bars end where the sizes start. */
    margin-right: 60px;
    font-variant-numeric: tabular-nums;
  }

  .marks span {
    position: absolute;
    transform: translateX(-50%);
  }

  .marks .first {
    transform: none;
  }

  .marks .last {
    transform: translateX(-100%);
  }

  .body {
    flex: 1;
    min-height: 0;
    padding-bottom: calc(var(--space-6) + var(--safe-bottom));
    overflow: hidden auto;
    overscroll-behavior: contain;
  }

  .empty {
    margin: 0;
    padding: var(--space-6) var(--space-4);
    color: var(--color-ink-muted);
    text-align: center;
  }

  .heading {
    position: sticky;
    top: 0;
    z-index: 3;
    margin: 0;
    background: var(--color-surface);
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
  }

  .fold {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--row-height);
    padding: 0 var(--space-4);
    text-align: left;
  }

  .chevron {
    display: grid;
    transition: rotate var(--duration-fast) var(--ease-out);
  }

  .fold[aria-expanded='true'] .chevron {
    rotate: 90deg;
  }

  .name {
    flex: none;
    font-weight: var(--weight-medium);
  }

  .rule {
    flex: 1;
    min-width: 0;
    color: var(--color-ink-muted);
  }

  .count {
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .agent {
    position: relative;
    display: grid;
    grid-template-columns: var(--columns);
    align-items: center;
    column-gap: var(--space-3);
    min-height: 46px;
    padding: 2px var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .agent:has(.open:hover) {
    background: var(--color-surface-hover);
  }

  .agent.over {
    background: var(--color-danger-soft);
    box-shadow: inset 4px 0 var(--color-danger);
  }

  .open {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
  }

  .open:focus-visible {
    outline-offset: -2px;
  }

  .who {
    display: flex;
    grid-column: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-size: var(--text-sm);
  }

  .single .who {
    grid-row: 1 / span 2;
  }

  .what {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* An agent on an offline computer may have moved on: nothing here says it works now. */
  .offline .who :global(.status) {
    animation: none;
    opacity: 0.5;
  }

  .context {
    display: flex;
    grid-row: 1 / span 2;
    grid-column: 2;
    align-items: center;
    gap: var(--space-2);
  }

  .bar {
    position: relative;
    flex: 1;
    height: 10px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--color-surface-active);
  }

  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--color-ink-muted);
  }

  .warn .fill {
    background: var(--color-warning);
  }

  .over .fill {
    background: repeating-linear-gradient(
      135deg,
      var(--color-danger) 0 5px,
      color-mix(in srgb, var(--color-danger) 55%, var(--color-surface)) 5px 8px
    );
  }

  .mark {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--color-ink);
    opacity: 0.55;
  }

  .limit {
    opacity: 1;
  }

  .size {
    flex: none;
    width: 52px;
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .warn .size,
  .over .size {
    font-weight: 700;
  }

  .info,
  .line {
    display: contents;
  }

  .state,
  .where,
  .last,
  .extra {
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .state,
  .where,
  .last {
    grid-row: 1 / span 2;
  }

  .state {
    grid-column: 3;
  }

  .asks {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .where {
    grid-column: 4;
  }

  .last {
    grid-column: 5;
    text-align: right;
  }

  .extra {
    grid-row: 2;
    grid-column: 1;
    padding-left: 22px;
  }

  .hand {
    display: flex;
    grid-row: 1 / span 2;
    grid-column: 6;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .answer {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .ask {
    position: relative;
    z-index: 2;
    min-height: var(--row-height);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .ask span {
    display: inline-flex;
    align-items: center;
    min-height: 34px;
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    box-shadow: inset 0 0 0 1px var(--color-border-strong);
  }

  .ask:hover span {
    background: var(--color-surface-hover);
  }

  .over .ask span {
    background: var(--color-accent);
    box-shadow: none;
    color: var(--color-ink-inverse);
  }

  .over .ask:hover span {
    background: var(--color-accent-hover);
  }

  /* Small screens: the query matches COMPACT_MEDIA_QUERY in lib/state/layoutStore.svelte.ts. */
  @media (max-width: 767.98px), (pointer: coarse) and (max-width: 1023.98px) {
    .screen {
      --row-height: 48px;
      --touch-min: 48px;
    }

    .scale {
      display: block;
    }

    .head {
      display: none;
    }

    .agent {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0 var(--space-2);
      padding: 10px var(--space-4) 0;
    }

    .agent .who,
    .context {
      grid-row: auto;
      grid-column: 1 / -1;
    }

    .context {
      margin-top: 6px;
    }

    .info {
      display: block;
      grid-row: 3;
      grid-column: 1;
      min-width: 0;
      min-height: 0;
      padding: var(--space-1) 0;
    }

    .line {
      display: block;
      overflow: hidden;
      color: var(--color-ink-muted);
      font-size: var(--text-xs);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .where:not(.none)::before,
    .line .last::before {
      content: '· ';
    }

    .extra {
      padding-left: 0;
    }

    .hand {
      grid-row: 3;
      grid-column: 2;
      min-height: 52px;
    }
  }
</style>
