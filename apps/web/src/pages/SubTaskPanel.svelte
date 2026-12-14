<script lang="ts">
  import type { AgentId, FeedAgent, TaskId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import Button from '../components/atoms/Button.svelte';
  import Markdown from '../components/atoms/Markdown.svelte';
  import { statusLines } from '../lib/core/taskRail.ts';
  import { taskChatPath, taskPath } from '../lib/routing/routes.ts';
  import { getAsksStore, getRouter, getTasksStore } from '../lib/state/context.ts';
  import SessionChat from './SessionChat.svelte';
  import { transcriptTaskView } from './taskChat.ts';

  /**
   * A sub-task in the context rail, under the rail's header row: a short status line, then on a
   * large screen its latest chat with a composer (a switcher when it has several open chats), on
   * a phone a button that opens the chat full screen.
   */
  interface Props {
    taskId: TaskId;
    compact?: boolean;
  }

  let { taskId, compact = false }: Props = $props();

  const tasks = getTasksStore();
  const asks = getAsksStore();
  const router = getRouter();

  const task = $derived(tasks.task(taskId));
  const status = $derived(statusLines(task?.state ?? ''));

  $effect(() => {
    const id = taskId;
    untrack(() => {
      void tasks.loadDetail(id).catch(() => undefined);
    });
  });

  /** Open chats, latest activity first. */
  const chats = $derived.by((): readonly FeedAgent[] => {
    const feed = tasks.sessionsOf(taskId);
    const known = new Set(feed.map((s) => s.id));
    return [...feed, ...(tasks.detail(taskId)?.sessions ?? []).filter((s) => !known.has(s.id))]
      .filter((s) => s.closedAt === null)
      .sort((a, b) =>
        (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt),
      );
  });

  let picked = $state<AgentId | null>(null);
  const shown = $derived(chats.find((c) => c.id === picked) ?? chats[0]);

  const chatTask = $derived(
    shown === undefined
      ? undefined
      : transcriptTaskView({ tasks, asks }, taskId, shown.id, undefined),
  );

  function open() {
    router.navigate(shown ? taskChatPath(taskId, shown.id) : taskPath(taskId));
  }
</script>

<div class="panel">
  <div class="status">
    <h4 class="label">Status</h4>
    {#if status}
      <div class="text"><Markdown source={status} /></div>
    {:else}
      <p class="muted">{task ? 'No report yet.' : 'Loading…'}</p>
    {/if}
  </div>

  {#if compact}
    <div class="open">
      <Button variant="outline" size="lg" onclick={open}>Open chat</Button>
    </div>
  {:else if shown && task}
    {#if chats.length > 1}
      <div class="switcher" role="tablist" aria-label="Chats">
        {#each chats as chat (chat.id)}
          <button
            type="button"
            role="tab"
            class:current={chat.id === shown.id}
            aria-selected={chat.id === shown.id}
            onclick={() => {
              picked = chat.id;
            }}
          >
            {chat.title}
          </button>
        {/each}
      </div>
    {/if}
    <div class="chat">
      {#key shown.id}
        <SessionChat projectId={task.projectId} agentId={shown.id} task={chatTask} />
      {/key}
    </div>
  {:else}
    <p class="muted pad">{tasks.detail(taskId) ? 'No chat yet.' : 'Loading…'}</p>
  {/if}
</div>

<style>
  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .status {
    flex: none;
    padding: var(--space-3) var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .label {
    margin: 0 0 var(--space-1);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .text {
    font-size: var(--text-chat);
  }

  .muted {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .pad {
    padding: var(--space-3) var(--space-4);
  }

  .open {
    --touch-min: 48px;
    padding: var(--space-3) var(--space-4);
  }

  .switcher {
    display: flex;
    flex: none;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    overflow-x: auto;
    border-bottom: 1px solid var(--color-border);
  }

  .switcher button {
    flex: none;
    max-width: 14em;
    padding: var(--space-1) var(--space-2);
    overflow: hidden;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }

  .switcher button.current {
    background: var(--color-surface-raised, var(--color-border));
    color: var(--color-ink);
  }

  .chat {
    position: relative;
    flex: 1;
    min-height: 0;
  }
</style>
