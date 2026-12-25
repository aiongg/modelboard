<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Forward from '@lucide/svelte/icons/forward';
  import MessageSquareX from '@lucide/svelte/icons/message-square-x';
  import Plus from '@lucide/svelte/icons/plus';
  import type { TaskId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import type { Quote } from '../../lib/core/quotes.ts';
  import { taskState } from '../../lib/core/statusState.ts';
  import { cardIcon } from '../../railCards/registry.ts';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusIcon from '../atoms/StatusIcon.svelte';
  import OverflowMenu from '../molecules/OverflowMenu.svelte';
  import QuoteButton from '../molecules/QuoteButton.svelte';
  import RailCatchup from '../molecules/RailCatchup.svelte';
  import type {
    ContextRailActions,
    ContextRailView,
    MenuRow,
    RailChatRow,
    RailTaskRow,
  } from '../types.ts';

  /**
   * The task view's context rail, top to bottom: Needs you, Chats, Sub-tasks, Resources, and
   * Task (pin, rename, close, merge…; a row with a form opens it in place under the row).
   * Something opened from it (or from the chat) replaces the overview under a slim back row.
   */
  interface Props {
    view: ContextRailView;
    actions: ContextRailActions;
    /** The Task section's rows; none: no section. */
    taskRows?: readonly MenuRow[];
    /** What shows in place of the overview; absent: the overview. */
    content?: Snippet | undefined;
    /** The shown content's name, on the back row. */
    contentTitle?: string;
    onBack: () => void;
    /** The ⋯ menu on the back row, for what the shown content offers. */
    contentRows?: readonly MenuRow[];
    /** Quotes made from selected text in the rail; absent: no Quote button. */
    onQuote?: ((quote: Quote) => void) | undefined;
    /** Shows "Quoted in your message" under the rail while set. */
    quoted?: { count: number; onGo: () => void; onDismiss: () => void } | null;
    /** Small screens: every tap target is 48px high. */
    compact?: boolean;
  }

  let {
    view,
    actions,
    taskRows = [],
    content,
    contentTitle = '',
    onBack,
    contentRows = [],
    onQuote,
    quoted = null,
    compact = false,
  }: Props = $props();

  let railEl = $state<HTMLElement>();
  let closedChatsOpen = $state(false);
  let doneOpen = $state(false);
  let addingSubTask = $state(false);
  let subTaskTitle = $state('');
  /** The Task row whose form shows under it. */
  let openTaskRow = $state<string | null>(null);

  function addSubTask() {
    const title = subTaskTitle.trim();
    if (title !== '') actions.onAddSubTask(title);
    subTaskTitle = '';
    addingSubTask = false;
  }
</script>

{#snippet taskRow(row: RailTaskRow)}
  <button
    type="button"
    class="row"
    style:--depth={row.depth}
    onclick={() => {
      actions.onOpen({ kind: 'task', taskId: row.id });
    }}
  >
    <ProjectKey projectKey={row.projectKey} color={row.color} path={row.path} />
    <span class="row-title">{row.title}</span>
    <span class="age">{row.age}</span>
    <StatusIcon state={taskState(row.status)} />
  </button>
{/snippet}

{#snippet heading(label: string, count?: number)}
  <h3 class="heading">
    {label}{#if count !== undefined && count > 0}<span class="count">{count}</span>{/if}
  </h3>
{/snippet}

{#snippet chatRow(chat: RailChatRow, open: () => void, close?: () => void)}
  {#snippet line()}
    <button type="button" class="row" class:current={chat.current} onclick={open}>
      <span class="row-title">{chat.title}</span>
      <span class="age">{chat.age}</span>
      <StatusIcon state={chat.state} label={chat.label} />
    </button>
  {/snippet}
  {#if close}
    <div class="chat-line">
      {@render line()}
      <IconButton icon={MessageSquareX} label="Close chat" size="sm" onclick={close} />
    </div>
  {:else}
    {@render line()}
  {/if}
{/snippet}

<div class="rail" class:compact data-scroll-region bind:this={railEl}>
  {#if content}
    <div class="back-row">
      <IconButton icon={ArrowLeft} label="Back in the rail" size="sm" onclick={onBack} />
      <span class="back-title">{contentTitle}</span>
      {#if contentRows.length > 0}
        <OverflowMenu label="Resource menu" rows={contentRows} sheet={compact} align="end" />
      {/if}
    </div>
    <div class="content">{@render content()}</div>
  {:else}
    <div class="overview">
      {#if view.catchup}
        <RailCatchup
          view={view.catchup}
          linkTask={actions.linkTask}
          onRefresh={actions.onRefreshCatchup}
          onOpenTask={(taskId: TaskId) => {
            actions.onOpen({ kind: 'task', taskId });
          }}
        />
      {/if}
      <section>
        <div class="section-head">
          {@render heading('Chats', view.chats.length)}
          {#if view.open}
            <button type="button" class="add-note" onclick={actions.onNewChat}>
              <Icon icon={Plus} size={14} /> New chat
            </button>
          {/if}
        </div>
        <div class="list">
          {#each view.chats as chat (chat.id)}
            {@render chatRow(
              chat,
              () => {
                actions.onOpenChat(chat.id);
              },
              () => {
                actions.onCloseChat(chat.id);
              },
            )}
          {/each}
          {#if view.chats.length === 0}
            <p class="muted small">{view.loading ? 'Loading…' : 'No chats yet.'}</p>
          {/if}
          {#if view.closedChats.length > 0}
            <button
              type="button"
              class="row group"
              aria-expanded={closedChatsOpen}
              onclick={() => {
                closedChatsOpen = !closedChatsOpen;
              }}
            >
              <span class="chevron" class:open={closedChatsOpen}>
                <Icon icon={ChevronRight} size={14} />
              </span>
              <span class="row-title">{view.closedChats.length} closed</span>
            </button>
            {#if closedChatsOpen}
              {#each view.closedChats as chat (chat.id)}
                {@render chatRow(chat, () => {
                  actions.onOpen({ kind: 'session', agentId: chat.id });
                })}
              {/each}
            {/if}
          {/if}
          {#if view.handoffs > 0}
            <button
              type="button"
              class="row group"
              onclick={() => {
                actions.onOpen({ kind: 'handoffs' });
              }}
            >
              <span class="chevron"><Icon icon={Forward} size={14} /></span>
              <span class="row-title">
                {view.handoffs}
                {view.handoffs === 1 ? 'handoff' : 'handoffs'}
              </span>
            </button>
          {/if}
        </div>
      </section>

      {#if view.subTasks.length > 0 || view.doneSubTasks.length > 0 || view.open}
        <section>
          <div class="section-head">
            {@render heading('Sub-tasks', view.subTasks.length)}
            {#if view.open}
              <button
                type="button"
                class="add-note"
                onclick={() => {
                  addingSubTask = true;
                }}
              >
                <Icon icon={Plus} size={14} /> Add
              </button>
            {/if}
          </div>
          <div class="list">
            {#if addingSubTask}
              <form
                class="add-form"
                onsubmit={(event) => {
                  event.preventDefault();
                  addSubTask();
                }}
              >
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  class="add-input"
                  placeholder="Sub-task title"
                  aria-label="Sub-task title"
                  autofocus
                  bind:value={subTaskTitle}
                  onblur={addSubTask}
                  onkeydown={(event) => {
                    if (event.key === 'Escape') {
                      subTaskTitle = '';
                      addingSubTask = false;
                    }
                  }}
                />
              </form>
            {/if}
            {#each view.subTasks as row (row.id)}
              {@render taskRow(row)}
            {/each}
            {#if view.doneSubTasks.length > 0}
              <button
                type="button"
                class="row group"
                aria-expanded={doneOpen}
                onclick={() => {
                  doneOpen = !doneOpen;
                }}
              >
                <span class="chevron" class:open={doneOpen}>
                  <Icon icon={ChevronRight} size={14} />
                </span>
                <span class="row-title">{view.doneSubTasks.length} done</span>
              </button>
              {#if doneOpen}
                {#each view.doneSubTasks as row (row.id)}
                  {@render taskRow(row)}
                {/each}
              {/if}
            {/if}
          </div>
        </section>
      {/if}

      <section>
        <div class="section-head">
          {@render heading('Resources', view.items.length)}
          {#if view.open}
            <button type="button" class="add-note" onclick={actions.onAddNote}>
              <Icon icon={Plus} size={14} /> Add
            </button>
          {/if}
        </div>
        {#if view.items.length > 0}
          <div class="list">
            {#each view.items as card (card.id)}
              <button
                type="button"
                class="row"
                onclick={() => {
                  actions.onOpen({ kind: 'card', cardId: card.id });
                }}
              >
                {#if card.image !== undefined}
                  <img class="row-thumb" src={card.image} alt="" loading="lazy" decoding="async" />
                {:else if card.color !== undefined}
                  <span class="kind">
                    <span class="swatch" style:background="var(--note-{card.color})"></span>
                  </span>
                {:else}
                  <span class="kind"><Icon icon={cardIcon(card.kind)} size={14} /></span>
                {/if}
                <span class="row-title">{card.title}</span>
                {#if card.version > 1}<span class="version">v{card.version}</span>{/if}
                <span class="age">{card.age}</span>
              </button>
            {/each}
          </div>
        {:else}
          <p class="muted small">{view.loading ? 'Loading…' : 'Nothing yet.'}</p>
        {/if}
      </section>

      {#if taskRows.length > 0}
        <section>
          {@render heading('Task')}
          <div class="list">
            {#each taskRows as row (row.id)}
              {@const form = row.submenu}
              <button
                type="button"
                class="row action"
                aria-expanded={form ? openTaskRow === row.id : undefined}
                disabled={row.disabled !== undefined}
                title={row.description}
                onclick={() => {
                  if (form) openTaskRow = openTaskRow === row.id ? null : row.id;
                  else row.onSelect?.();
                }}
              >
                <span class="kind"><Icon icon={row.icon} size={18} /></span>
                <span class="row-title" aria-hidden={row.description ? 'true' : undefined}>
                  {row.label}
                </span>
                {#if row.description}<span class="visually-hidden">{row.description}</span>{/if}
                {#if row.disabled}<span class="row-hint">{row.disabled}</span>{/if}
              </button>
              {#if form && openTaskRow === row.id}
                <div class="row-form">
                  {@render form(() => {
                    openTaskRow = null;
                  })}
                </div>
              {/if}
            {/each}
          </div>
        </section>
      {/if}
    </div>
  {/if}
  {#if quoted}
    <div class="quoted" role="status">
      <span class="quoted-text">
        Quoted in your message<span class="quoted-count">&nbsp;·&nbsp;{quoted.count}</span>
      </span>
      {#if compact}
        <button type="button" class="quoted-go" onclick={quoted.onGo}>Go to message</button>
      {/if}
      <IconButton icon={X} label="Dismiss" size="sm" onclick={quoted.onDismiss} />
    </div>
  {/if}
</div>

{#if onQuote}
  <QuoteButton root={railEl} {onQuote} />
{/if}

<style>
  .swatch {
    width: 12px;
    height: 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 3px;
  }

  .rail.compact {
    --touch-min: 48px;
  }

  .rail {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .quoted {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) var(--space-3);
    padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
    border-radius: var(--radius-pill);
    background: var(--color-ink);
    color: var(--color-ink-inverse);
    font-size: var(--text-sm);
  }

  .quoted-text {
    flex: 1;
    min-width: 0;
  }

  .quoted-count {
    opacity: 0.7;
  }

  .quoted-go {
    min-height: max(32px, var(--touch-min, 0px));
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font: inherit;
    font-weight: var(--weight-medium);
    cursor: pointer;
  }

  .overview {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    flex: 1;
    min-height: 0;
    padding: var(--space-3) var(--space-4) var(--space-6);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .add-note {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-1);
    height: max(var(--control-size-sm), var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .add-note:hover {
    background: var(--color-surface-hover);
    color: var(--color-ink);
  }

  .heading {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .section-head .heading {
    margin: 0;
  }

  .chat-line {
    display: flex;
    align-items: center;
  }

  .chat-line .row {
    flex: 1;
    min-width: 0;
  }

  .row.current {
    background: var(--color-surface-hover);
    font-weight: var(--weight-medium);
  }

  .count {
    font-weight: var(--weight-regular);
    letter-spacing: 0;
  }

  .list {
    display: flex;
    flex-direction: column;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: max(32px, var(--touch-min, 0px));
    padding: 0 var(--space-2) 0 calc(var(--space-2) + var(--depth, 0) * 18px);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-chat);
    text-align: left;
    cursor: pointer;
  }

  .row:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .row:disabled {
    cursor: default;
  }

  .row-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group {
    color: var(--color-ink-muted);
  }

  .row.action {
    min-height: max(40px, var(--touch-min, 0px));
  }

  .row.action:disabled {
    color: var(--color-ink-muted);
    cursor: default;
  }

  .row-hint {
    flex: none;
    max-width: 50%;
    overflow: hidden;
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-form {
    margin: 0 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
  }

  .chevron {
    display: flex;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .kind {
    display: flex;
    color: var(--color-ink-muted);
  }

  .row-thumb {
    display: block;
    flex: none;
    width: 36px;
    height: 36px;
    margin-block: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
    object-fit: cover;
  }

  .version {
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-size: var(--text-sm);
  }

  .age {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .add-form {
    padding: 0 var(--space-2);
  }

  .add-input {
    width: 100%;
    height: max(32px, var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-chat);
  }

  .muted {
    margin: 0;
    color: var(--color-ink-muted);
  }

  .small {
    font-size: var(--text-sm);
  }

  .back-row {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    height: max(40px, var(--touch-min, 0px));
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .back-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-chat);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
</style>
