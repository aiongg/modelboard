<script lang="ts">
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import Check from '@lucide/svelte/icons/check';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import Merge from '@lucide/svelte/icons/merge';
  import Play from '@lucide/svelte/icons/play';
  import Star from '@lucide/svelte/icons/star';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import {
    AgentId,
    isTaskUnread,
    taskKey,
    taskPath as taskPathOf,
    type ItemId,
    type TaskId,
  } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import TaskCloseForm from '../components/organisms/TaskCloseForm.svelte';
  import TaskHeader from '../components/organisms/TaskHeader.svelte';
  import TaskMergePicker from '../components/organisms/TaskMergePicker.svelte';
  import type { MenuRow } from '../components/types.ts';
  import type { MergeCandidate } from '../lib/core/taskMerge.ts';
  import TodoStart from '../components/organisms/TodoStart.svelte';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { nowTimestamp } from '../lib/core/clock.ts';
  import { toggleSide } from '../lib/core/shellLayout.ts';
  import { resolveBindings } from '../lib/core/shortcuts.ts';
  import { taskChatPath, taskPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getAsksStore,
    getBoardSlotsStore,
    getDevicePrefsStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
    getTextDrafts,
  } from '../lib/state/context.ts';
  import { navKey } from '../lib/state/tasksStore.svelte.ts';
  import { newChatDraftKey, todoDraftKey } from '../lib/state/textDrafts.svelte.ts';
  import type { SetPageChrome } from './pageChrome.ts';
  import { PinnedNav } from './pinnedNav.ts';
  import { RailNav, RouteRailNav, type RailNavigation } from './railNav.svelte.ts';
  import SessionChat from './SessionChat.svelte';
  import { transcriptTaskView } from './taskChat.ts';
  import TaskRail from './TaskRail.svelte';
  import { TaskNavViews } from './taskNavViews.ts';

  /**
   * A task's view: header, one of its chats (`?chat=<id>`, else the newest open one; `?chat=new`
   * or a to-do: the composer that starts one), the context rail.
   */
  interface Props {
    taskId: TaskId;
    /** The context rail's toggle, for the header's end. */
    railToggle: Snippet;
    onChrome: SetPageChrome;
    /**
     * Small screens: no dot map, the chat as on a phone, and the rail and what opens in it as
     * routes of their own.
     */
    compact?: boolean;
  }

  let { taskId, railToggle, onChrome, compact = false }: Props = $props();

  const tasks = getTasksStore();
  const asks = getAsksStore();
  const agents = getAgentsStore();
  const projects = getProjectsStore();
  const slots = getBoardSlotsStore();
  const devicePrefs = getDevicePrefsStore();
  const drafts = getTextDrafts();
  const router = getRouter();
  const views = new TaskNavViews(tasks, projects, slots);
  const pinnedNav = new PinnedNav(slots, tasks, router);
  /** What the context rail shows; the chat opens cards, files, steps and sessions with `railNav.open`. */
  // The shell mounts the other layout's page when the layout changes, so `compact` stays.
  const railNav: RailNavigation = untrack(() => compact)
    ? new RouteRailNav(router, () => taskPath(taskId))
    : new RailNav(() => {
        devicePrefs.setShell(toggleSide(devicePrefs.shell, 'rail', false));
      });

  /** The card the owner came for (a search hit opens `/t/:id?card=<id>`): the rail shows it. */
  const railCardId = $derived(new URLSearchParams(router.search).get('card') as ItemId | null);

  const task = $derived(tasks.task(taskId));
  const project = $derived(task ? projects.displayOf(task.projectId) : undefined);
  const live = $derived(tasks.liveSession(taskId));
  /** The chat asked for in the address: one of the task's, `new`, or none. */
  const chosen = $derived.by((): AgentId | 'new' | null => {
    const chat = new URLSearchParams(router.search).get('chat');
    if (chat === 'new') return 'new';
    const id = AgentId.safeParse(chat);
    return id.success ? id.data : null;
  });
  const starting = $derived(
    chosen === 'new' ? null : tasks.pendingStart(taskId, chosen ?? undefined),
  );
  /** The chat shown: the one chosen, else the newest open one, or the one a send is starting. */
  const sessionId = $derived.by((): AgentId | null => {
    if (chosen === 'new') return null;
    const own = (id: AgentId) =>
      tasks.agent(id)?.taskId === taskId ||
      tasks.detail(taskId)?.sessions.some((s) => s.id === id) === true ||
      starting?.sessionId === id;
    if (chosen !== null && own(chosen)) return chosen;
    return live?.id ?? starting?.sessionId ?? null;
  });
  const brief = $derived(tasks.brief(taskId));
  const ref = $derived(task ? views.refOfTask(task) : null);
  const pinned = $derived(ref !== null && slots.isPinned(ref));
  const dots = $derived(compact ? null : pinnedNav.dots(ref));
  const draftKey = $derived(chosen === 'new' ? newChatDraftKey(taskId) : todoDraftKey(taskId));

  const chatTask = $derived(
    sessionId === null
      ? undefined
      : transcriptTaskView({ tasks, asks }, taskId, sessionId, railNav.open),
  );

  $effect(() => {
    const id = taskId;
    untrack(() => {
      tasks.markOpened(navKey('task', id));
      // Handoff lines and card chips read the task's cards, with the rail shut too.
      if (!tasks.detail(id)) void tasks.loadDetail(id).catch(() => undefined);
    });
  });

  $effect(() => {
    const cardId = railCardId;
    if (cardId !== null) {
      untrack(() => {
        railNav.open({ kind: 'card', cardId });
      });
    }
  });

  /** The task this one was merged into, and its key when known. */
  const mergedInto = $derived.by(() => {
    const id = task?.mergedInto ?? null;
    if (id === null) return null;
    const target = tasks.task(id);
    const key = target && project ? taskKey(project.key, target) : null;
    return { id, key };
  });

  const mergeError = $derived(
    tasks.mergeError?.taskId === taskId || tasks.mergeError?.into === taskId
      ? tasks.mergeError
      : null,
  );

  // Opening the task reads its report.
  $effect(() => {
    if (task && isTaskUnread(task)) {
      untrack(() => {
        tasks.markSeen(taskId);
      });
    }
  });

  // The first message shows in the new chat while its start is on the way, also after a reload.
  $effect(() => {
    const start = starting;
    if (!start?.message) return;
    const { id, text } = start.message;
    untrack(() => {
      agents.showOutgoing(start.sessionId, {
        id,
        text,
        createdAt: nowTimestamp(),
        attachments: [],
        state: 'sending',
      });
    });
  });

  function startSession(text: string) {
    const id = tasks.start(taskId, undefined, text);
    drafts.set(draftKey, '');
    if (chosen === 'new') router.navigate(taskChatPath(taskId, id), { replace: true });
  }

  /** The project's other open tasks, latest changed first. */
  const mergeCandidates: readonly MergeCandidate[] = $derived(
    task
      ? tasks.open
          .filter((t) => t.projectId === task.projectId && t.id !== taskId && t.number > 0)
          .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
          .map((t) => ({
            id: t.id,
            key: taskKey(project?.key ?? '?', t),
            title: t.title,
            aliases: t.aliases,
          }))
      : [],
  );

  /** The header's ⋯ menu: what the rail's action buttons used to do. */
  const menuRows = $derived.by((): MenuRow[] => {
    if (!task) return [];
    const open = task.lifecycle === 'open';
    const todo = tasks.sessionsOf(taskId).length === 0;
    const shown =
      sessionId === null ? undefined : tasks.sessionsOf(taskId).find((s) => s.id === sessionId);
    const rows: MenuRow[] = [];
    if (open && todo) {
      rows.push({
        id: 'start',
        label: tasks.starting(taskId) ? 'Starting…' : 'Start',
        icon: Play,
        onSelect: () => {
          tasks.start(taskId);
        },
      });
    }
    if (open) {
      rows.push({ id: 'done', label: 'Done', icon: Check, submenu: doneForm });
      rows.push({ id: 'drop', label: 'Drop', icon: CircleSlash, submenu: dropForm });
    }
    rows.push({
      id: 'star',
      label: task.starred ? 'Unstar' : 'Star',
      icon: Star,
      onSelect: () => {
        tasks.update(taskId, { starred: !task.starred });
      },
    });
    rows.push({
      id: 'review',
      label: task.ownerReview ? 'I no longer review this' : 'I review this',
      icon: UserCheck,
      onSelect: () => {
        tasks.update(taskId, { ownerReview: !task.ownerReview });
      },
    });
    if (open && shown?.closedAt === null && sessionId !== null) {
      const id = sessionId;
      rows.push({
        id: 'handoff',
        label: 'Hand off',
        icon: ArrowRightLeft,
        onSelect: () => {
          agents.handOff(id);
        },
      });
    }
    if (open && mergeCandidates.length > 0) {
      rows.push({ id: 'merge', label: 'Merge into…', icon: Merge, submenu: mergeStep });
    }
    return rows;
  });

  function closeTask(outcome: 'done' | 'dropped', summary: string) {
    tasks.close(taskId, { outcome, summary, evidence: [] });
  }

  const onKeydown = pinnedNav.keydown(() => ref, resolveBindings(), isMacPlatform());

  $effect(() => {
    onChrome({ header, rail });
    return () => {
      onChrome({});
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet doneForm(close: () => void)}
  <TaskCloseForm
    outcome="done"
    onConfirm={(summary: string) => {
      close();
      closeTask('done', summary);
    }}
    onCancel={close}
  />
{/snippet}

{#snippet dropForm(close: () => void)}
  <TaskCloseForm
    outcome="dropped"
    onConfirm={(summary: string) => {
      close();
      closeTask('dropped', summary);
    }}
    onCancel={close}
  />
{/snippet}

{#snippet mergeStep(close: () => void)}
  <TaskMergePicker
    sourceKey={task ? taskKey(project?.key ?? '?', task) : ''}
    candidates={mergeCandidates}
    onMerge={(into: TaskId) => {
      close();
      tasks.merge(taskId, into);
      router.navigate(taskPath(into), { replace: true });
    }}
    onCancel={close}
  />
{/snippet}

{#snippet header()}
  {#if task && project}
    <TaskHeader
      projectKey={project.key}
      color={project.color}
      path={taskPathOf(task)}
      title={task.title}
      status={tasks.status(task)}
      onRename={(title: string) => {
        tasks.update(taskId, { title });
      }}
      {dots}
      dotLabel={pinnedNav.labelOf}
      onDot={(index: number) => {
        pinnedNav.go(ref, index);
      }}
      pinned={ref === null ? null : pinned}
      onPin={() => {
        if (ref === null) return;
        if (pinned) slots.remove(ref);
        else slots.pin(ref);
      }}
      {menuRows}
      {railToggle}
      {compact}
    />
  {:else}
    <span class="line-placeholder"></span>
    {@render railToggle()}
  {/if}
{/snippet}

{#snippet rail()}
  <TaskRail {taskId} nav={railNav} shownChat={sessionId} {compact} />
{/snippet}

<svelte:head>
  <title>{task ? `${task.title} · Modelboard` : 'Modelboard'}</title>
</svelte:head>

<div class="page">
  {#if mergedInto}
    {@const path = taskPath(mergedInto.id)}
    <p class="merge-line">
      Merged into <a
        href={path}
        onclick={(event) => {
          event.preventDefault();
          router.navigate(path);
        }}
      >
        {mergedInto.key ?? 'another task'}
      </a>
    </p>
  {/if}
  {#if mergeError}
    <p class="merge-line error" role="alert">
      The merge did not go through: {mergeError.message}
      <button
        type="button"
        class="dismiss"
        onclick={() => {
          tasks.dismissMergeError();
        }}
      >
        Dismiss
      </button>
    </p>
  {/if}
  <div class="content">
    {#if !task}
      <p class="center muted">{tasks.loaded() ? 'This task is not open here.' : 'Loading…'}</p>
    {:else if sessionId !== null}
      {#key sessionId}
        <SessionChat projectId={task.projectId} agentId={sessionId} task={chatTask} {compact} />
      {/key}
    {:else if task.lifecycle !== 'open'}
      <p class="center muted">{tasks.detail(taskId) ? 'No chat.' : 'Loading…'}</p>
    {:else}
      <TodoStart
        brief={chosen === 'new' ? null : (brief?.text ?? null)}
        hint={chosen === 'new'
          ? 'New chat on this task. Your first message starts it.'
          : 'No chat yet. Your first message starts one.'}
        draft={drafts.get(draftKey)}
        onDraft={(text: string) => {
          drafts.set(draftKey, text);
        }}
        onStart={startSession}
      />
    {/if}
  </div>
</div>

<style>
  .line-placeholder {
    flex: 1;
  }

  .muted {
    color: var(--color-ink-muted);
  }

  .page {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
  }

  .content {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .merge-line {
    flex: none;
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--color-border);
    font-size: var(--text-sm);
  }

  .merge-line.error {
    color: var(--color-danger);
  }

  .dismiss {
    margin-left: var(--space-2);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .center {
    margin: var(--space-6) auto;
    text-align: center;
  }
</style>
