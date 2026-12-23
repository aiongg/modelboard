<script lang="ts">
  import type { AgentId } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import TaskHeader from '../components/organisms/TaskHeader.svelte';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { resolveBindings } from '../lib/core/shortcuts.ts';
  import { boardPath, taskPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardSlotsStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import { followContinuation } from './followContinuation.svelte.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { PinnedNav } from './pinnedNav.ts';
  import { goBack } from './railNav.svelte.ts';
  import SessionChat from './SessionChat.svelte';
  import { TaskNavViews } from './taskNavViews.ts';

  /**
   * A chat (a session with no task): the task view's header and chat, with "Make a task" and
   * "Close chat".
   */
  interface Props {
    agentId: AgentId;
    onChrome: SetPageChrome;
    /** Small screens: the chat as on a phone. */
    compact?: boolean;
  }

  let { agentId, onChrome, compact = false }: Props = $props();

  const tasks = getTasksStore();
  const agents = getAgentsStore();
  const projects = getProjectsStore();
  const slots = getBoardSlotsStore();
  const router = getRouter();
  const views = new TaskNavViews(tasks, projects, slots);
  const pinnedNav = new PinnedNav(slots, router);

  const agent = $derived(tasks.agent(agentId) ?? agents.get(agentId));
  const project = $derived(agent ? projects.displayOf(agent.projectId) : undefined);
  const ref = $derived(agent ? views.refOfChat(agent) : null);
  const pinned = $derived(ref !== null && slots.isPinned(ref));

  $effect(() => {
    const id = agentId;
    untrack(() => {
      tasks.markOpened(navKey('chat', id));
    });
  });

  followContinuation(agents, router, () => agentId);

  function makeTask() {
    if (!agent) return;
    const taskId = tasks.makeTask(agent);
    router.navigate(taskPath(taskId));
  }

  /** The chat leaves the lists and the board, and its agent stops; a message brings it back. */
  function closeChat() {
    tasks.closeChat(agentId);
    if (compact) goBack(router, boardPath());
    else router.navigate(boardPath());
  }

  const onKeydown = pinnedNav.keydown(() => ref, resolveBindings(), isMacPlatform());

  $effect(() => {
    onChrome({ header });
    return () => {
      onChrome({});
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet header()}
  {#if agent && project}
    <TaskHeader
      projectKey={project.key}
      color={project.color}
      path={null}
      title={agent.title}
      onRename={(title: string) => {
        void agents.configure(agentId, { title });
      }}
      pinned={ref === null ? null : pinned}
      onPin={() => {
        if (ref === null) return;
        if (pinned) slots.remove(ref);
        else slots.pin(ref);
      }}
      onMakeTask={agent.taskId === null ? makeTask : undefined}
      onCloseChat={closeChat}
      {compact}
    />
  {:else}
    <span class="line-placeholder"></span>
  {/if}
{/snippet}

<svelte:head>
  <title>{agent ? `${agent.title} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

{#if agent}
  <SessionChat projectId={agent.projectId} {agentId} {compact} />
{:else}
  <p class="center">{tasks.loaded() ? 'This chat is not known here.' : 'Loading…'}</p>
{/if}

<style>
  .line-placeholder {
    flex: 1;
  }

  .center {
    margin: var(--space-6) auto;
    color: var(--color-ink-muted);
    text-align: center;
  }
</style>
