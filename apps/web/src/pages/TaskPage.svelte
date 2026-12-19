<script lang="ts">
  import {
    AgentId,
    isTaskUnread,
    noteFirstLine,
    taskKey,
    taskPath as taskPathOf,
    type ItemId,
    type MockupItem,
    type NoteColor,
    type NoteItem,
    type TaskId,
  } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import NoteStrip from '../components/molecules/NoteStrip.svelte';
  import TaskHeader from '../components/organisms/TaskHeader.svelte';
  import TodoStart from '../components/organisms/TodoStart.svelte';
  import type { NavItemView, RailNoteView } from '../components/types.ts';
  import { isMacPlatform } from '../lib/actions/keyboard.ts';
  import { nowTimestamp } from '../lib/core/clock.ts';
  import { splitNoteTitle } from '../lib/core/noteTitle.ts';
  import { formatAge, formatElapsed } from '../lib/core/usage.ts';
  import { toggleSide } from '../lib/core/shellLayout.ts';
  import { resolveBindings } from '../lib/core/shortcuts.ts';
  import { chatNote, earlierVersions, noteItemCount } from '../lib/core/taskRail.ts';
  import { mockupOfSearch, withMockup, withoutMockup } from '../lib/routing/mockupRoute.ts';
  import { railSearch } from '../lib/routing/railRoute.ts';
  import { boardPath, taskChatPath, taskPath } from '../lib/routing/routes.ts';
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
  import MockupFull from '../railCards/MockupFull.svelte';
  import NoteFull from '../railCards/NoteFull.svelte';
  import { PinnedNav } from './pinnedNav.ts';
  import {
    goBack,
    RailNav,
    RouteRailNav,
    withMockups,
    type RailNavigation,
  } from './railNav.svelte.ts';
  import SessionChat from './SessionChat.svelte';
  import { transcriptTaskView } from './taskChat.ts';
  import TaskRail from './TaskRail.svelte';
  import { TaskNavViews } from './taskNavViews.ts';
  import { goUp, upLink } from './taskUp.ts';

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
     * Small screens: the chat as on a phone, no Board page, and the rail and what opens in it as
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
  const pinnedNav = new PinnedNav(slots, router);
  /**
   * What the context rail shows; the chat opens cards, files, steps and sessions with
   * `railNav.open`, and mockup cards large over chat and rail.
   */
  const railNav: RailNavigation = withMockups(
    // The shell mounts the other layout's page when the layout changes, so `compact` stays.
    untrack(() => compact)
      ? new RouteRailNav(router, () => taskPath(taskId))
      : new RailNav(() => {
          devicePrefs.setShell(toggleSide(devicePrefs.shell, 'rail', false));
        }),
    (id) => tasks.detail(taskId)?.cards.find((c) => c.id === id) ?? tasks.card(id),
    openLarge,
  );

  /** The mockup or note shown large over chat and rail (`?mockup=`), and its task's cards. */
  const mockup = $derived(mockupOfSearch(router.search));
  const mockupTask = $derived(mockup?.taskId ?? taskId);
  const mockupCards = $derived(mockup ? tasks.detail(mockupTask)?.cards : undefined);
  const largeCard = $derived(mockupCards?.find((c) => c.id === mockup?.cardId) ?? null);
  const mockupCard = $derived(largeCard?.kind === 'mockup' ? largeCard : null);
  const largeNote = $derived(largeCard?.kind === 'note' ? largeCard : null);

  /** The large note as the sticky shows it; the brief stays read-only here. */
  const largeNoteView = $derived.by((): RailNoteView | null => {
    if (!largeNote) return null;
    const author = largeNote.sourceSessionId ?? largeNote.data.source?.agentId ?? null;
    const brief = mockupCards?.find((c) => c.kind === 'note')?.id === largeNote.id;
    return {
      id: largeNote.id,
      text: largeNote.data.text,
      brief,
      who:
        author === null
          ? 'You'
          : (agents.get(author)?.title ?? tasks.agent(author)?.title ?? 'Agent'),
      when: formatAge(Date.now() - Date.parse(largeNote.updatedAt)),
      full: true,
      color: largeNote.data.color,
      pinned: largeNote.pinned,
      onChat: largeNote.data.onChat === true,
      items: noteItemCount(splitNoteTitle(largeNote.data.text).body),
      edit: false,
      locked: brief,
    };
  });

  /** The note shown as a strip on the chat, if any. */
  const stripNote = $derived(chatNote(tasks.detail(taskId)?.cards ?? []));
  /** A pinned note the rail scrolls to and highlights, after a tap on the strip. */
  let focusNote = $state<ItemId | null>(null);

  function openStripNote(note: NoteItem) {
    if (note.pinned) {
      focusNote = note.id;
      railNav.overview();
    } else {
      railNav.open({ kind: 'card', cardId: note.id });
    }
  }

  function openLarge(card: MockupItem | NoteItem) {
    const path = taskPath(taskId);
    // A search hit's `?card=` gives way to the task, so closing the mockup leads there.
    if (new URLSearchParams(router.search).has('card')) {
      router.navigate(path, { replace: true });
    }
    const of = card.taskId === null || card.taskId === taskId ? null : card.taskId;
    router.navigate(`${path}${withMockup(router.search, { cardId: card.id, taskId: of })}`);
  }

  function closeMockup() {
    goBack(router, `${taskPath(taskId)}${withoutMockup(router.search)}`);
  }

  // A sub-task's mockup opened from an address: its task's cards load for it.
  $effect(() => {
    const id = mockupTask;
    if (mockup && id !== taskId) {
      untrack(() => {
        if (!tasks.detail(id)) void tasks.loadDetail(id).catch(() => undefined);
      });
    }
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
    // A fork made here shows before the server has it.
    const own = (id: AgentId) =>
      tasks.agent(id)?.taskId === taskId ||
      agents.get(id)?.taskId === taskId ||
      tasks.detail(taskId)?.sessions.some((s) => s.id === id) === true ||
      starting?.sessionId === id;
    if (chosen !== null && own(chosen)) return chosen;
    return live?.id ?? starting?.sessionId ?? null;
  });
  const brief = $derived(tasks.brief(taskId));
  /** A sub-task's arrow to its parent; on phones the shell's bar holds it in the back button's place. */
  const up = $derived.by(() => {
    if (compact) return null;
    const link = upLink(
      task?.parentId,
      (id) => tasks.task(id),
      (id) => projects.taskKeyOf(id),
    );
    return (
      link && {
        label: link.label,
        onOpen: () => {
          goUp(router, link);
        },
      }
    );
  });
  /**
   * A phone goes back to where the closed task came from, as its back button does: the parent
   * task for a sub-task, else home. Large screens keep the task on screen, marked closed.
   */
  function leave() {
    if (!compact || !task) return;
    const link = upLink(
      task.parentId,
      (id) => tasks.task(id),
      (id) => projects.taskKeyOf(id),
    );
    if (link) goUp(router, link);
    else router.goTo(boardPath());
  }

  const ref = $derived(task ? views.refOfTask(task) : null);
  const pinnedItems = $derived(views.pinned(views.listed(null)));
  const draftKey = $derived(chosen === 'new' ? newChatDraftKey(taskId) : todoDraftKey(taskId));

  const chatTask = $derived(
    sessionId === null ? undefined : transcriptTaskView({ asks }, sessionId, railNav.open),
  );

  $effect(() => {
    const id = taskId;
    untrack(() => {
      tasks.markOpened(navKey('task', id));
      // Handoff lines and card chips read the task's cards, with the rail shut too.
      if (!tasks.detail(id)) void tasks.loadDetail(id).catch(() => undefined);
    });
  });

  // Opened from an address before its machine's feed listed it, the load above went to this
  // instance; once listed, the request finds the task's machine.
  const listed = $derived(task !== undefined);
  $effect(() => {
    const id = taskId;
    if (!listed) return;
    untrack(() => {
      if (!tasks.detail(id)) void tasks.loadDetail(id).catch(() => undefined);
    });
  });

  // Waits for the task's cards, so a mockup's hit opens it large.
  const cardsLoaded = $derived(tasks.detail(taskId) !== undefined);
  $effect(() => {
    const cardId = railCardId;
    if (cardId !== null && cardsLoaded) {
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
    const projectKey = target && projects.taskKeyOf(target.projectId);
    const key = target && projectKey ? taskKey(projectKey, target) : null;
    return { id, key };
  });

  const mergeError = $derived(
    tasks.mergeError?.taskId === taskId || tasks.mergeError?.into === taskId
      ? tasks.mergeError
      : null,
  );

  let pageVisible = $state(document.visibilityState === 'visible');
  const taskKnown = $derived(task !== undefined);

  // The task on screen: coming to it and leaving it record when the owner last looked.
  $effect(() => {
    const id = taskId;
    if (!pageVisible || !taskKnown) return;
    untrack(() => {
      tasks.markShown(id);
    });
    return () => {
      untrack(() => {
        tasks.markLeft(id);
      });
    };
  });

  // Turns that end while the task is on screen are read.
  $effect(() => {
    if (pageVisible && task && isTaskUnread(task)) {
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

  /** The project's root folder in the rail; where it already shows on a phone, nothing happens. */
  function openFiles() {
    const shown = railNav.current;
    if (compact && shown?.kind === 'file' && shown.path === '') return;
    railNav.open({ kind: 'file', path: '' });
  }

  const onKeydown = pinnedNav.keydown(() => ref, resolveBindings(), isMacPlatform());

  $effect(() => {
    onChrome({ header, rail, cover: mockup ? cover : undefined });
    return () => {
      onChrome({});
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />
<svelte:document
  onvisibilitychange={() => {
    pageVisible = document.visibilityState === 'visible';
  }}
/>

{#snippet header()}
  {#if task && project}
    <TaskHeader
      projectKey={projects.taskKeyOf(task.projectId) ?? project.key}
      color={project.color}
      path={taskPathOf(task)}
      title={task.title}
      onRename={(title: string) => {
        tasks.update(taskId, { title });
      }}
      {pinnedItems}
      currentId={navKey('task', taskId)}
      onPinned={(item: NavItemView) => {
        const to = slots.slotOf(item.ref);
        if (to !== null) pinnedNav.go(ref, to);
      }}
      onBoard={compact
        ? undefined
        : () => {
            router.navigate(boardPath());
          }}
      onFiles={openFiles}
      {railToggle}
      {up}
      {compact}
    />
  {:else}
    <span class="line-placeholder"></span>
    {@render railToggle()}
  {/if}
{/snippet}

{#snippet cover()}
  {#if largeNote}
    {@const note = largeNote}
    {@const home = note.taskId ?? mockupTask}
    <NoteFull
      note={largeNoteView}
      loading={false}
      onTextChange={(text: string) => {
        tasks.editNote(home, note.id, text);
      }}
      onTextCommit={() => {
        tasks.commitNote(note.id);
      }}
      onColor={(color: NoteColor) => {
        tasks.setNoteData(home, note.id, { color });
      }}
      onPin={(pinned: boolean) => {
        tasks.pinCard(home, note.id, pinned);
      }}
      onChat={(shown: boolean) => {
        tasks.setNoteData(home, note.id, { onChat: shown });
      }}
      onDelete={largeNoteView?.brief
        ? undefined
        : () => {
            const title = splitNoteTitle(note.data.text).title;
            tasks.deleteNote(home, note, title === null ? 'note' : `“${title}”`);
            // A phone shows the panel's overview in the overlay's place, so neither the
            // overlay nor the rail's view of the note is left to step back through.
            if (compact)
              router.navigate(`${taskPath(taskId)}?${railSearch(null)}`, { replace: true });
            else closeMockup();
          }}
      onClose={closeMockup}
      {compact}
    />
  {:else}
    <MockupFull
      card={mockupCard}
      loading={mockupCards === undefined}
      earlier={mockupCard && mockupCards
        ? earlierVersions(mockupCards, mockupCard.id).map((c) => c.id)
        : []}
      onVersion={(id: ItemId) => {
        const path = taskPath(taskId);
        const of = mockup?.taskId ?? null;
        router.navigate(`${path}${withMockup(router.search, { cardId: id, taskId: of })}`, {
          replace: true,
        });
      }}
      onClose={closeMockup}
      {compact}
    />
  {/if}
{/snippet}

{#snippet rail()}
  <TaskRail
    {taskId}
    nav={railNav}
    shownChat={sessionId}
    onLarge={openLarge}
    {focusNote}
    onFocused={() => {
      focusNote = null;
    }}
    onClosed={leave}
    {compact}
  />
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
  {#if task && stripNote}
    {@const note = stripNote}
    <NoteStrip
      title={splitNoteTitle(note.data.text).title ?? noteFirstLine(note.data.text) ?? 'Note'}
      color={note.data.color}
      items={noteItemCount(splitNoteTitle(note.data.text).body)}
      age={formatAge(Date.now() - Date.parse(note.updatedAt))}
      onOpen={() => {
        openStripNote(note);
      }}
    />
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
        briefChanged={brief?.updatedAt && brief.updatedAt > brief.createdAt
          ? formatElapsed(Date.now() - Date.parse(brief.updatedAt))
          : null}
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
