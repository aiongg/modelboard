<script lang="ts">
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import {
    isTaskUnread,
    taskKey,
    type AgentEntry,
    type BoardSlotRef,
    type AgentId,
    type BoardItem,
    type DiffData,
    type ItemId,
    type NoteItem,
    type Task,
    type TaskId,
  } from '@modelboard/shared';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import Icon from '../components/atoms/Icon.svelte';
  import ContextRail from '../components/organisms/ContextRail.svelte';
  import RailFile from '../components/organisms/RailFile.svelte';
  import TaskPreview from '../components/organisms/TaskPreview.svelte';
  import Transcript from '../components/organisms/Transcript.svelte';
  import type {
    ContextRailActions,
    ContextRailView,
    RailNoteView,
    RailTaskRow,
    RailTarget,
  } from '../components/types.ts';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import {
    earlierVersions,
    journalText,
    railCards,
    railNotes,
    subTaskRows,
    type SubTaskRow,
  } from '../lib/core/taskRail.ts';
  import type { WrittenItem } from '../lib/core/boardWrites.ts';
  import { groupTranscript, type AttachedItem } from '../lib/core/transcript.ts';
  import type { MergeCandidate } from '../lib/core/taskMerge.ts';
  import { formatAge, formatElapsed } from '../lib/core/usage.ts';
  import { taskPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardSlotsStore,
    getBoardStores,
    getDevicePrefsStore,
    getDiffStores,
    getFilesStores,
    getGithubStore,
    getProjectsStore,
    getRouter,
    getTasksStore,
  } from '../lib/state/context.ts';
  import RailCard from '../railCards/RailCard.svelte';
  import type { RailCardContext } from '../railCards/types.ts';
  import { sentChipView, writtenChipView } from './itemChips.ts';
  import {
    diffWindowView,
    loadDiffWindow,
    projectFilesActions,
    projectFilesData,
    projectFolderName,
  } from './projectFiles.ts';
  import type { RailNavigation } from './railNav.svelte.ts';

  /** The task view's context rail over the stores, and what is opened in it. */
  interface Props {
    taskId: TaskId;
    nav: RailNavigation;
    /** Small screens: pickers show as bottom sheets. */
    compact?: boolean;
  }

  let { taskId, nav, compact = false }: Props = $props();

  const tasks = getTasksStore();
  const projects = getProjectsStore();
  const agents = getAgentsStore();
  const boards = getBoardStores();
  const filesStores = getFilesStores();
  const diffStores = getDiffStores();
  const github = getGithubStore();
  const router = getRouter();
  const devicePrefs = getDevicePrefsStore();
  const slots = getBoardSlotsStore();

  const task = $derived(tasks.task(taskId));
  const projectId = $derived(task?.projectId);
  const detail = $derived(tasks.detail(taskId));
  const cards = $derived(detail?.cards ?? []);

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  });

  $effect(() => {
    const id = taskId;
    untrack(() => {
      void tasks.loadDetail(id).catch(() => undefined);
    });
  });

  $effect(() => {
    if (projectId) boards.get(projectId).ensureLoaded();
  });

  const sessions = $derived(detail?.sessions ?? []);
  const live = $derived(tasks.liveSession(taskId));
  const sessionNumber = $derived(new Map(sessions.map((s, index) => [s.id, index + 1])));

  /** "Session 2", or "Agent" for one not of this task. */
  function sessionName(id: AgentId): string {
    const n = sessionNumber.get(id);
    return n === undefined ? (agents.get(id)?.title ?? 'Agent') : `Session ${String(n)}`;
  }

  const ago = (at: string): string => formatElapsed(now - Date.parse(at));

  function noteView(card: NoteItem, brief: boolean): RailNoteView {
    const author = card.sourceSessionId ?? card.data.source?.agentId ?? null;
    return {
      id: card.id,
      text: card.data.text,
      brief,
      who: author === null ? 'You' : sessionName(author),
      when: ago(card.updatedAt),
      full: devicePrefs.noteFull.includes(card.id),
      folded: devicePrefs.noteFolded.includes(card.id),
    };
  }

  function taskRow({ task: t, depth }: SubTaskRow): RailTaskRow {
    const project = projects.all.get(t.projectId);
    const shown = tasks.task(t.id) ?? t;
    return {
      id: t.id,
      projectKey: project?.key ?? '?',
      color: project?.color ?? 'blue',
      number: t.number,
      title: shown.title,
      status: tasks.status(shown),
      unread: isTaskUnread(shown),
      depth,
    };
  }

  let newNoteId = $state<ItemId | null>(null);

  const subTasks = $derived(
    subTaskRows(taskId, [...(detail?.children ?? []), ...tasks.open.filter((t) => t.parentId)]),
  );

  const projectKey = $derived(projectId ? (projects.all.get(projectId)?.key ?? '?') : '?');

  /** The project's other open tasks, latest changed first. */
  const mergeCandidates: readonly MergeCandidate[] = $derived(
    tasks.open
      .filter((t) => t.projectId === projectId && t.id !== taskId && t.number > 0)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .map((t) => ({
        id: t.id,
        key: taskKey(projectKey, t.number),
        title: t.title,
        aliases: t.aliases,
      })),
  );

  const view: ContextRailView = $derived.by(() => {
    const notes = railNotes(cards);
    const shown = task;
    return {
      notes: notes.map((n, index) => noteView(n, index === 0)),
      newNoteId,
      status: shown ? tasks.status(shown) : 'todo',
      stall: shown?.stall?.reason ?? null,
      updated: shown ? `updated ${ago(shown.updatedAt)}` : '',
      state: shown?.state ?? '',
      open: shown?.lifecycle === 'open',
      todo: tasks.sessionsOf(taskId).length === 0,
      starting: tasks.starting(taskId),
      starred: shown?.starred ?? false,
      ownerReview: shown?.ownerReview ?? false,
      canHandOff: live !== undefined && shown?.lifecycle === 'open',
      key: shown ? taskKey(projectKey, shown.number) : '',
      mergeCandidates,
      subTasks: subTasks.mine.map(taskRow),
      agentSubTasks: subTasks.byAgents.map(taskRow),
      cards: railCards(cards).map(({ card, version }) => ({
        id: card.id,
        kind: card.kind,
        title: itemLabel(card).title,
        age: formatAge(now - Date.parse(card.createdAt)),
        version,
      })),
      dependencies: (detail?.dependsOn ?? []).map((t) => taskRow({ task: t, depth: 0 })),
      sessions: [...sessions].reverse().map((s) => {
        const isLive = s.id === live?.id;
        const ended = s.lastActivityAt ?? s.createdAt;
        return {
          id: s.id,
          label: [sessionName(s.id), s.model, s.role].filter(Boolean).join(' · '),
          detail: isLive ? 'this conversation' : `ended ${ago(ended)}`,
          live: isLive,
        };
      }),
      journal: [...(detail?.journal ?? [])].reverse().map((e) => ({
        id: e.id,
        at: formatAge(now - Date.parse(e.at)),
        who:
          e.actor === 'owner'
            ? 'You'
            : e.actor === 'system'
              ? 'System'
              : e.actor.startsWith('plugin:')
                ? e.actor.slice('plugin:'.length)
                : sessionName(e.actor as AgentId),
        text: journalText(e),
      })),
      loading: detail === undefined,
    };
  });

  const actions: ContextRailActions = {
    onNoteText: (id, text) => {
      tasks.editNote(taskId, id, text);
    },
    onNoteCommit: (id) => {
      tasks.commitNote(id);
      if (newNoteId === id) newNoteId = null;
    },
    onNoteFull: (id, full) => {
      devicePrefs.setNoteFull(id, full);
    },
    onNoteFolded: (id, folded) => {
      devicePrefs.setNoteFolded(id, folded);
    },
    onAddNote: () => {
      const boardId = projectId ? boards.get(projectId).board?.id : undefined;
      const boardOfCards = cards[0]?.boardId;
      const target = boardId ?? boardOfCards;
      if (target) newNoteId = tasks.addNote(taskId, target);
    },
    onStart: () => {
      tasks.start(taskId);
    },
    onClose: (outcome, summary) => {
      tasks.close(taskId, { outcome, summary, evidence: [] });
    },
    onStar: (starred) => {
      tasks.update(taskId, { starred });
    },
    onOwnerReview: (ownerReview) => {
      tasks.update(taskId, { ownerReview });
    },
    onHandOff: () => {
      if (live) agents.handOff(live.id);
    },
    onMerge: (into) => {
      if (!projectId) return;
      // The target takes the merged task's board slot, unless it has one: done here, since a
      // task on another machine is on this instance's board.
      const ref: BoardSlotRef = {
        kind: 'task',
        id: taskId,
        machine: projects.machineOf(projectId),
      };
      const index = slots.slotOf(ref);
      tasks.merge(taskId, into);
      if (index !== null) {
        const target: BoardSlotRef = { ...ref, id: into };
        slots.remove(ref);
        if (!slots.isPinned(target)) slots.place(target, index);
      }
      router.navigate(taskPath(into), { replace: true });
    },
    onOpen: (target) => {
      nav.open(target);
    },
  };

  // What opened targets need from the project.
  const files = $derived(projectId ? filesStores.get(projectId) : null);
  const diffs = $derived(projectId ? diffStores.get(projectId) : null);

  const cardCtx: RailCardContext | null = $derived.by(() => {
    if (!projectId || !files || !diffs) return null;
    const pid = projectId;
    const diffStore = diffs;
    return {
      files: projectFilesData(files, diffStore),
      fileActions: projectFilesActions(files, diffStore),
      rootName: projectFolderName(projects, pid),
      diffView: (data: DiffData) => diffWindowView(diffStore, data),
      onDiffLoad: (data: DiffData) => {
        loadDiffWindow(diffStore, data, true);
      },
      github: (repo, items) => github.view(pid, repo, items),
      githubDetail: (repo, number) => github.detail(pid, repo, number),
      onGithubDetailLoad: (repo, number, updatedAt) => {
        void github.loadDetail(pid, repo, number, updatedAt);
      },
      githubDiff: (repo) => github.diffAccess(pid, repo),
      githubSummaries: (repo) => github.summaryAccess(pid, repo),
      onGithubRefresh: (repo, items) => {
        void github.refresh(pid, repo, items);
      },
      note: (card) => noteView(card, railNotes(cards)[0]?.id === card.id),
      onNoteText: actions.onNoteText,
      onNoteCommit: actions.onNoteCommit,
      onNoteFull: actions.onNoteFull,
      onNoteFolded: actions.onNoteFolded,
      onOpen: actions.onOpen,
    };
  });

  const current = $derived(nav.current);

  // Step transcripts load when opened; the latest answer per step is kept while the rail lives.
  const stepEntries = new SvelteMap<string, readonly AgentEntry[] | 'failed'>();
  const stepKey = (agentId: AgentId, toolUseId: string) => `${agentId}:${toolUseId}`;

  $effect(() => {
    const target = current;
    if (target?.kind === 'session') void agents.ensureEntries(target.agentId);
    if (target?.kind !== 'step') return;
    const key = stepKey(target.agentId, target.toolUseId);
    untrack(() => {
      agents.listStepEntries(target.agentId, target.toolUseId).then(
        (entries) => {
          stepEntries.set(key, entries);
        },
        () => {
          if (!stepEntries.has(key)) stepEntries.set(key, 'failed');
        },
      );
    });
  });

  function cardOf(id: ItemId): BoardItem | undefined {
    return cards.find((c) => c.id === id);
  }

  function otherTask(id: TaskId): Task | undefined {
    return (
      tasks.task(id) ??
      detail?.children.find((t) => t.id === id) ??
      detail?.dependsOn.find((t) => t.id === id)
    );
  }

  function targetTitle(target: RailTarget): string {
    switch (target.kind) {
      case 'card': {
        const card = cardOf(target.cardId);
        return card ? itemLabel(card).title : 'Card';
      }
      case 'file': {
        const range =
          target.from === undefined
            ? ''
            : `:${String(target.from)}${target.to !== undefined && target.to !== target.from ? `-${String(target.to)}` : ''}`;
        return `${target.path}${range}`;
      }
      case 'step':
        return 'Sub-agent';
      case 'session':
        return sessionName(target.agentId);
      case 'task':
        return otherTask(target.taskId)?.title ?? 'Task';
    }
  }

  const agentTitle = (id: AgentId): string | null => agents.get(id)?.title ?? null;
  const board = $derived(projectId ? boards.get(projectId) : null);
</script>

{#snippet transcript(
  entries: readonly AgentEntry[] | undefined,
  loading: boolean,
  agentId: AgentId,
)}
  {#if board}
    <Transcript
      groups={groupTranscript({ entries: entries ?? [] })}
      running={false}
      live={null}
      {loading}
      variant="chat"
      {agentTitle}
      sentChip={(attached: AttachedItem) => sentChipView(board, attached)}
      writtenChip={(written: WrittenItem) => writtenChipView(board, written)}
      loadStepEntries={(toolUseId: string) => agents.listStepEntries(agentId, toolUseId)}
    />
  {/if}
{/snippet}

{#snippet content()}
  {#if current?.kind === 'card'}
    {@const card = cardOf(current.cardId)}
    {#if card && cardCtx}
      {@const earlier = earlierVersions(cards, card.id)}
      {#if earlier.length > 0}
        <div class="versions">
          <span>v{earlier.length + 1}</span>
          Earlier:
          {#each earlier as old, index (old.id)}
            <button
              type="button"
              onclick={() => {
                nav.open({ kind: 'card', cardId: old.id });
              }}
            >
              v{earlier.length - index}
            </button>
          {/each}
        </div>
      {/if}
      {#key card.id}
        <RailCard {card} ctx={cardCtx} />
      {/key}
    {:else}
      <p class="notice">{detail ? 'This card is not part of this task.' : 'Loading…'}</p>
    {/if}
  {:else if current?.kind === 'file'}
    {#if cardCtx}
      {#key `${current.path}:${String(current.from)}`}
        <RailFile
          files={cardCtx.files}
          actions={cardCtx.fileActions}
          rootName={cardCtx.rootName}
          path={current.path}
          range={current.from === undefined
            ? null
            : { from: current.from, to: current.to ?? current.from }}
          note={current.note}
        />
      {/key}
    {/if}
  {:else if current?.kind === 'session'}
    {@render transcript(
      agents.entries.get(current.agentId),
      !agents.loaded.has(current.agentId),
      current.agentId,
    )}
  {:else if current?.kind === 'step'}
    {@const entries = stepEntries.get(stepKey(current.agentId, current.toolUseId))}
    {#if entries === 'failed'}
      <p class="notice">Couldn't load this run's steps.</p>
    {:else}
      {@render transcript(entries, entries === undefined, current.agentId)}
    {/if}
  {:else if current?.kind === 'task'}
    {@const other = otherTask(current.taskId)}
    {@const project = other ? projects.all.get(other.projectId) : undefined}
    {#if other}
      <TaskPreview
        projectKey={project?.key ?? '?'}
        color={project?.color ?? 'blue'}
        number={other.number}
        title={other.title}
        status={tasks.status(other)}
        state={other.state}
        brief={tasks.brief(other.id)?.text ?? null}
      />
    {:else}
      <p class="notice">This task is not open here.</p>
    {/if}
  {/if}
{/snippet}

{#snippet openTask()}
  {#if current?.kind === 'task'}
    {@const id = current.taskId}
    <a
      class="open-link"
      href={taskPath(id)}
      onclick={(event) => {
        event.preventDefault();
        router.navigate(taskPath(id));
      }}
    >
      Open <Icon icon={ExternalLink} size={14} />
    </a>
  {/if}
{/snippet}

<ContextRail
  {view}
  {actions}
  content={current ? content : undefined}
  contentTitle={current ? targetTitle(current) : ''}
  contentAction={current?.kind === 'task' ? openTask : undefined}
  onBack={nav.back}
  {compact}
/>

<style>
  .versions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-4);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .versions span {
    color: var(--color-ink);
    font-weight: var(--weight-medium);
  }

  .versions button {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-accent);
    font: inherit;
    cursor: pointer;
  }

  .open-link {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-2);
    color: var(--color-accent);
    font-size: var(--text-sm);
    text-decoration: none;
  }

  .notice {
    margin: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
