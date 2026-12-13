<script lang="ts">
  import Pin from '@lucide/svelte/icons/pin';
  import type { AgentId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import IconButton from '../components/atoms/IconButton.svelte';
  import TaskTitleLine from '../components/molecules/TaskTitleLine.svelte';
  import {
    getAgentsStore,
    getBoardSlotsStore,
    getProjectsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import SessionChat from './SessionChat.svelte';
  import { TaskNavViews } from './taskNavViews.ts';

  /** A chat (a session with no task): its header and its transcript. */
  interface Props {
    agentId: AgentId;
    onChrome: SetPageChrome;
  }

  let { agentId, onChrome }: Props = $props();

  const tasks = getTasksStore();
  const agents = getAgentsStore();
  const projects = getProjectsStore();
  const slots = getBoardSlotsStore();
  const views = new TaskNavViews(tasks, projects, slots);

  const agent = $derived(tasks.agent(agentId) ?? agents.get(agentId));
  const project = $derived(agent ? projects.all.get(agent.projectId) : undefined);
  const ref = $derived(agent ? views.refOfChat(agent) : null);
  const pinned = $derived(ref !== null && slots.isPinned(ref));

  $effect(() => {
    const id = agentId;
    untrack(() => {
      tasks.markOpened(navKey('chat', id));
    });
  });

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });
</script>

{#snippet header()}
  {#if agent && project}
    <TaskTitleLine
      projectKey={project.key}
      color={project.color}
      number={null}
      title={agent.title}
      status={tasks.chatStatus(agent)}
    />
  {:else}
    <span class="line-placeholder"></span>
  {/if}
  {#if ref}
    <div class="end">
      <IconButton
        icon={Pin}
        label={pinned ? 'Unpin from the board' : 'Pin to the board'}
        size="sm"
        filled={pinned}
        active={pinned}
        aria-pressed={pinned}
        onclick={() => {
          if (pinned) slots.remove(ref);
          else slots.pin(ref);
        }}
      />
    </div>
  {/if}
{/snippet}

<svelte:head>
  <title>{agent ? `${agent.title} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

{#if agent}
  <SessionChat projectId={agent.projectId} {agentId} />
{:else}
  <p class="center">{tasks.loaded() ? 'This chat is not known here.' : 'Loading…'}</p>
{/if}

<style>
  .end {
    display: flex;
    align-items: center;
    margin-left: auto;
    padding-right: var(--space-2);
  }

  .line-placeholder {
    flex: 1;
  }

  .center {
    margin: var(--space-6) auto;
    color: var(--color-ink-muted);
    text-align: center;
  }
</style>
