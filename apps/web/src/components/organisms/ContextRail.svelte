<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import Merge from '@lucide/svelte/icons/merge';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Play from '@lucide/svelte/icons/play';
  import Plus from '@lucide/svelte/icons/plus';
  import Star from '@lucide/svelte/icons/star';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import type { TaskId } from '@modelboard/shared';
  import type { Snippet } from 'svelte';
  import { TASK_STATUS_LABEL } from '../../lib/core/taskFeed.ts';
  import { cardIcon } from '../../railCards/registry.ts';
  import Button from '../atoms/Button.svelte';
  import Icon from '../atoms/Icon.svelte';
  import IconButton from '../atoms/IconButton.svelte';
  import Markdown from '../atoms/Markdown.svelte';
  import Popover from '../atoms/Popover.svelte';
  import ProjectKey from '../atoms/ProjectKey.svelte';
  import StatusDot from '../atoms/StatusDot.svelte';
  import TaskStatusIcon from '../atoms/TaskStatusIcon.svelte';
  import RailNote from '../molecules/RailNote.svelte';
  import TaskMergePicker from './TaskMergePicker.svelte';
  import type { ContextRailActions, ContextRailView, RailChatRow, RailTaskRow } from '../types.ts';

  /**
   * The task view's context rail: the task's notes, status, actions, sub-tasks, cards,
   * dependencies, chats and journal. Something opened from it (or from the chat) replaces the
   * overview under a slim back row.
   */
  interface Props {
    view: ContextRailView;
    actions: ContextRailActions;
    /** What shows in place of the overview; absent: the overview. */
    content?: Snippet | undefined;
    /** The shown content's name, on the back row. */
    contentTitle?: string;
    /** At the back row's end, e.g. "Open" for a sub-task. */
    contentAction?: Snippet | undefined;
    onBack: () => void;
    /** Small screens: pickers show as bottom sheets. */
    compact?: boolean;
  }

  let {
    view,
    actions,
    content,
    contentTitle = '',
    contentAction,
    onBack,
    compact = false,
  }: Props = $props();

  const JOURNAL_SHOWN = 6;

  let agentsOpen = $state(false);
  let closedChatsOpen = $state(false);
  let allJournal = $state(false);
  let closing = $state<'done' | 'dropped' | null>(null);
  let summary = $state('');
  let doneAnchor = $state<HTMLElement>();
  let dropAnchor = $state<HTMLElement>();
  let merging = $state(false);
  let mergeAnchor = $state<HTMLElement>();

  const journal = $derived(allJournal ? view.journal : view.journal.slice(0, JOURNAL_SHOWN));

  function confirmClose() {
    if (closing === null) return;
    actions.onClose(closing, summary.trim());
    closing = null;
    summary = '';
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
    <TaskStatusIcon status={row.status} unread={row.unread} size={14} />
    <ProjectKey projectKey={row.projectKey} color={row.color} number={row.number} />
    <span class="row-title">{row.title}</span>
  </button>
{/snippet}

{#snippet heading(label: string, count?: number)}
  <h3 class="heading">
    {label}{#if count !== undefined && count > 0}<span class="count">{count}</span>{/if}
  </h3>
{/snippet}

{#snippet chatRow(chat: RailChatRow, open: () => void)}
  <button type="button" class="row" class:current={chat.current} onclick={open}>
    <span class="kind"><Icon icon={MessageSquare} size={14} /></span>
    <span class="row-title">{chat.title}</span>
    {#if chat.tone !== 'idle'}
      <span class="chat-status"><StatusDot tone={chat.tone} />{chat.status}</span>
    {/if}
    <span class="age">{chat.age}</span>
  </button>
{/snippet}

{#snippet closePrompt(outcome: 'done' | 'dropped', anchor: HTMLElement | undefined)}
  <Popover
    open={closing === outcome}
    onClose={() => {
      closing = null;
    }}
    label={outcome === 'done' ? 'Close as done' : 'Drop the task'}
    {anchor}
    width="320px"
  >
    <form
      class="close-form"
      onsubmit={(event) => {
        event.preventDefault();
        confirmClose();
      }}
    >
      <label class="close-label" for="rail-close-summary">
        {outcome === 'done' ? 'What was done?' : 'Why drop it?'}
      </label>
      <textarea
        id="rail-close-summary"
        class="close-text"
        rows="3"
        placeholder="Summary (optional)"
        bind:value={summary}
        onkeydown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            confirmClose();
          }
        }}></textarea>
      <div class="close-choices">
        <Button
          type="button"
          onclick={() => {
            closing = null;
          }}
        >
          Cancel
        </Button>
        <Button type="submit" variant="primary">{outcome === 'done' ? 'Done' : 'Drop'}</Button>
      </div>
    </form>
  </Popover>
{/snippet}

<div class="rail" data-scroll-region>
  {#if content}
    <div class="back-row">
      <IconButton icon={ArrowLeft} label="Back in the rail" size="sm" onclick={onBack} />
      <span class="back-title">{contentTitle}</span>
      {#if contentAction}{@render contentAction()}{/if}
    </div>
    <div class="content">{@render content()}</div>
  {:else}
    <div class="overview">
      <div class="notes">
        {#each view.notes as note (note.id)}
          <RailNote
            {note}
            editing={note.id === view.newNoteId}
            onTextChange={(text: string) => {
              actions.onNoteText(note.id, text);
            }}
            onTextCommit={() => {
              actions.onNoteCommit(note.id);
            }}
            onFull={(full: boolean) => {
              actions.onNoteFull(note.id, full);
            }}
            onFolded={(folded: boolean) => {
              actions.onNoteFolded(note.id, folded);
            }}
          />
        {/each}
        <button type="button" class="add-note" onclick={actions.onAddNote}>
          <Icon icon={Plus} size={14} /> Note
        </button>
      </div>

      <section class="status">
        <div class="status-line">
          <TaskStatusIcon status={view.status} size={16} />
          <span class="status-label">{TASK_STATUS_LABEL[view.status]}</span>
          {#if view.stall}<span class="stall">{view.stall}</span>{/if}
          <span class="muted">{view.updated}</span>
        </div>
        {#if view.state}
          <div class="state"><Markdown source={view.state} /></div>
        {:else if !view.todo}
          <p class="muted">No report yet.</p>
        {/if}
      </section>

      <div class="actions">
        {#if view.open}
          {#if view.todo}
            <Button variant="primary" disabled={view.starting} onclick={actions.onStart}>
              <Icon icon={Play} size={14} />{view.starting ? 'Starting…' : 'Start'}
            </Button>
          {/if}
          <span class="anchor" bind:this={doneAnchor}>
            <Button
              variant="outline"
              onclick={() => {
                closing = 'done';
              }}
            >
              <Icon icon={Check} size={14} />Done
            </Button>
          </span>
          {@render closePrompt('done', doneAnchor)}
          <span class="anchor" bind:this={dropAnchor}>
            <Button
              variant="outline"
              onclick={() => {
                closing = 'dropped';
              }}
            >
              <Icon icon={CircleSlash} size={14} />Drop
            </Button>
          </span>
          {@render closePrompt('dropped', dropAnchor)}
        {/if}
        <Button
          variant={view.starred ? 'primary' : 'outline'}
          aria-pressed={view.starred}
          onclick={() => {
            actions.onStar(!view.starred);
          }}
        >
          <Icon icon={Star} size={14} />Star
        </Button>
        <Button
          variant={view.ownerReview ? 'primary' : 'outline'}
          aria-pressed={view.ownerReview}
          onclick={() => {
            actions.onOwnerReview(!view.ownerReview);
          }}
        >
          <Icon icon={UserCheck} size={14} />I review this
        </Button>
        {#if view.canHandOff}
          <Button variant="outline" onclick={actions.onHandOff}>
            <Icon icon={ArrowRightLeft} size={14} />Hand off
          </Button>
        {/if}
        {#if view.open && view.mergeCandidates.length > 0}
          <span class="anchor" bind:this={mergeAnchor}>
            <Button
              variant="outline"
              onclick={() => {
                merging = !merging;
              }}
            >
              <Icon icon={Merge} size={14} />Merge into…
            </Button>
          </span>
          <Popover
            open={merging}
            onClose={() => {
              merging = false;
            }}
            label="Merge into another task"
            title="Merge into…"
            anchor={mergeAnchor}
            width="340px"
            sheet={compact}
          >
            <TaskMergePicker
              sourceKey={view.key}
              candidates={view.mergeCandidates}
              onMerge={(into: TaskId) => {
                merging = false;
                actions.onMerge(into);
              }}
              onCancel={() => {
                merging = false;
              }}
            />
          </Popover>
        {/if}
      </div>

      {#if view.subTasks.length > 0 || view.agentSubTasks.length > 0}
        <section>
          {@render heading('Sub-tasks', view.subTasks.length + view.agentSubTasks.length)}
          <div class="list">
            {#each view.subTasks as row (row.id)}
              {@render taskRow(row)}
            {/each}
            {#if view.agentSubTasks.length > 0}
              <button
                type="button"
                class="row group"
                aria-expanded={agentsOpen}
                onclick={() => {
                  agentsOpen = !agentsOpen;
                }}
              >
                <span class="chevron" class:open={agentsOpen}>
                  <Icon icon={ChevronRight} size={14} />
                </span>
                <span class="row-title">
                  {view.agentSubTasks.filter((r) => r.depth === 0).length} made by agents
                </span>
                {#if !agentsOpen}
                  <span class="dots">
                    {#each view.agentSubTasks.filter((r) => r.depth === 0) as row (row.id)}
                      <TaskStatusIcon status={row.status} size={12} />
                    {/each}
                  </span>
                {/if}
              </button>
              {#if agentsOpen}
                {#each view.agentSubTasks as row (row.id)}
                  {@render taskRow({ ...row, depth: row.depth + 1 })}
                {/each}
              {/if}
            {/if}
          </div>
        </section>
      {/if}

      <section>
        {@render heading('Cards', view.cards.length)}
        {#if view.cards.length > 0}
          <div class="list">
            {#each view.cards as card (card.id)}
              <button
                type="button"
                class="row"
                onclick={() => {
                  actions.onOpen({ kind: 'card', cardId: card.id });
                }}
              >
                <span class="kind"><Icon icon={cardIcon(card.kind)} size={14} /></span>
                <span class="row-title">{card.title}</span>
                {#if card.version > 1}<span class="version">v{card.version}</span>{/if}
                <span class="age">{card.age}</span>
              </button>
            {/each}
          </div>
        {:else}
          <p class="muted small">{view.loading ? 'Loading…' : 'No cards yet.'}</p>
        {/if}
      </section>

      {#if view.dependencies.length > 0}
        <section>
          {@render heading('Waits on', view.dependencies.length)}
          <div class="list">
            {#each view.dependencies as row (row.id)}
              {@render taskRow(row)}
            {/each}
          </div>
        </section>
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
            {@render chatRow(chat, () => {
              actions.onOpenChat(chat.id);
            })}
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
        </div>
      </section>

      {#if view.journal.length > 0}
        <section>
          {@render heading('Journal')}
          <ol class="journal">
            {#each journal as line (line.id)}
              <li>
                <span class="at">{line.at}</span>
                <span class="line"><b>{line.who}</b> {line.text}</span>
              </li>
            {/each}
          </ol>
          {#if view.journal.length > JOURNAL_SHOWN}
            <button
              type="button"
              class="more"
              onclick={() => {
                allJournal = !allJournal;
              }}
            >
              {allJournal ? 'Show fewer' : `All ${String(view.journal.length)} events`}
            </button>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  .rail {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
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

  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .add-note {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: var(--space-1);
    height: var(--control-size-sm);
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

  .status-line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }

  .status-label {
    font-weight: var(--weight-medium);
  }

  .stall {
    color: var(--color-warning);
  }

  .status-line .muted {
    margin-left: auto;
    font-size: var(--text-xs);
  }

  .state {
    margin-top: var(--space-2);
    font-size: var(--text-sm);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .actions :global(.button) {
    gap: var(--space-1);
  }

  .anchor {
    display: inline-flex;
  }

  .heading {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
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

  .row.current {
    background: var(--color-surface-hover);
    font-weight: var(--weight-medium);
  }

  .chat-status {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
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
    min-height: 32px;
    padding: 0 var(--space-2) 0 calc(var(--space-2) + var(--depth, 0) * 18px);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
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

  .chevron {
    display: flex;
    transition: transform var(--duration-fast) var(--ease-out);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .dots {
    display: flex;
    gap: 2px;
  }

  .kind {
    display: flex;
    color: var(--color-ink-muted);
  }

  .version {
    padding: 0 var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    font-size: var(--text-xs);
  }

  .age {
    flex: none;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .journal {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
  }

  .journal li {
    display: flex;
    gap: var(--space-2);
  }

  .at {
    flex: none;
    width: 72px;
    color: var(--color-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .line {
    min-width: 0;
    color: var(--color-ink);
  }

  .line b {
    font-weight: var(--weight-medium);
  }

  .more {
    margin-top: var(--space-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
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
    height: 40px;
    padding: 0 var(--space-2);
    border-bottom: 1px solid var(--color-border);
  }

  .back-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--text-sm);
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

  .close-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
  }

  .close-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .close-text {
    width: 100%;
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    font-size: var(--text-sm);
    resize: vertical;
  }

  .close-choices {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
