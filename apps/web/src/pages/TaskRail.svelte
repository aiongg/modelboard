<script lang="ts">
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import ArrowUpFromLine from '@lucide/svelte/icons/arrow-up-from-line';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Merge from '@lucide/svelte/icons/merge';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import NotebookPen from '@lucide/svelte/icons/notebook-pen';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Pin from '@lucide/svelte/icons/pin';
  import QuoteIcon from '@lucide/svelte/icons/quote';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import Play from '@lucide/svelte/icons/play';
  import Star from '@lucide/svelte/icons/star';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import UserRoundCog from '@lucide/svelte/icons/user-round-cog';
  import {
    catchupRefreshing,
    parseTaskKey,
    taskKey,
    taskPath as taskPathOf,
    type AgentEntry,
    type AgentId,
    type BoardItem,
    type DiffData,
    type AccountRef,
    type AccountSwitchPlan,
    type FeedAgent,
    type ItemId,
    type MockupItem,
    type NoteColor,
    type NoteItem,
    type Task,
    type TaskId,
  } from '@modelboard/shared';
  import { tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import StickyNote from '../components/molecules/StickyNote.svelte';
  import ContextRail from '../components/organisms/ContextRail.svelte';
  import RailFile from '../components/organisms/RailFile.svelte';
  import TaskAccountSwitchForm from '../components/organisms/TaskAccountSwitchForm.svelte';
  import TaskMergePicker from '../components/organisms/TaskMergePicker.svelte';
  import TaskRenameForm from '../components/organisms/TaskRenameForm.svelte';
  import Transcript from '../components/organisms/Transcript.svelte';
  import type {
    ContextRailActions,
    ContextRailView,
    MenuRow,
    RailCatchupView,
    RailChatRow,
    RailNoteView,
    RailTaskRow,
    RailTarget,
  } from '../components/types.ts';
  import { catchupShape } from '../lib/core/catchup.ts';
  import { itemLabel } from '../lib/core/itemChips.ts';
  import type { Quote, QuoteSource } from '../lib/core/quotes.ts';
  import { splitNoteTitle } from '../lib/core/noteTitle.ts';
  import {
    earlierVersions,
    noteItemCount,
    railItems,
    splitSubTasks,
    subTaskRows,
    type SubTaskRow,
  } from '../lib/core/taskRail.ts';
  import type { WrittenItem } from '../lib/core/boardWrites.ts';
  import { groupTranscript, type AttachedItem } from '../lib/core/transcript.ts';
  import type { MergeCandidate } from '../lib/core/taskMerge.ts';
  import { chatState, chatStateLabel } from '../lib/core/statusState.ts';
  import { formatAge } from '../lib/core/usage.ts';
  import { handoffBlocked, pickupBlocked } from '../lib/core/pickup.ts';
  import { taskChatPath, taskPath } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardSlotsStore,
    getBoardStores,
    getDevicePrefsStore,
    getDiffStores,
    getFilesStores,
    getGithubStore,
    getMachinesStore,
    getProjectsStore,
    getQuoteTargetStore,
    getRouter,
    getSettingsStore,
    getTasksStore,
  } from '../lib/state/context.ts';
  import RailCard from '../railCards/RailCard.svelte';
  import type { RailCardContext } from '../railCards/types.ts';
  import SubTaskRail from './SubTaskRail.svelte';
  import { thumbnailUrl } from '../lib/core/thumbnails.ts';
  import { sentChipView, writtenChipView } from './itemChips.ts';
  import { offlineNote, senderTitle } from './agentChat.ts';
  import {
    diffWindowView,
    loadDiffWindow,
    projectFilesActions,
    projectFilesData,
    projectFolderName,
  } from './projectFiles.ts';
  import type { RailNavigation } from './railNav.svelte.ts';
  import { TaskNavViews } from './taskNavViews.ts';

  /** The task view's context rail over the stores, and what is opened in it. */
  interface Props {
    taskId: TaskId;
    nav: RailNavigation;
    /** The chat the middle column shows. */
    shownChat: AgentId | null;
    /**
     * Shows a mockup or note card large over the task view; `nav` sends this task's mockups
     * there itself.
     */
    onLarge: (card: MockupItem | NoteItem) => void;
    /** A card shows large over the task view; the rail waits for it to close. */
    largeOpen?: boolean;
    /** A pinned note to scroll to and highlight once the overview shows it, e.g. from the chat. */
    focusNote?: ItemId | null;
    /** `focusNote` was shown. */
    onFocused?: (() => void) | undefined;
    /** The owner closed the task from here; its own page takes a phone back. */
    onClosed?: (() => void) | undefined;
    /** Small screens: leaves the rail for the chat. */
    onGoToMessage?: (() => void) | undefined;
    /** Small screens: 48px tap targets. */
    compact?: boolean;
  }

  let {
    taskId,
    nav,
    shownChat,
    onLarge,
    largeOpen = false,
    focusNote = null,
    onFocused,
    onClosed,
    onGoToMessage,
    compact = false,
  }: Props = $props();

  const quoteTarget = getQuoteTargetStore();

  /** Quotes from the rail go into the composer of the task's chat, when it shows. */
  const onQuote = $derived(
    quoteTarget.available
      ? (quote: Quote) => {
          quoteTarget.add(quote);
        }
      : undefined,
  );
  const quoted = $derived(
    quoteTarget.noticed
      ? {
          count: quoteTarget.count,
          onGo: () => {
            onGoToMessage?.();
            // The chat is hidden while the rail covers it.
            void tick().then(() => {
              quoteTarget.focus();
            });
          },
          onDismiss: () => {
            quoteTarget.dismiss();
          },
        }
      : null,
  );
  $effect(() => () => {
    quoteTarget.dismiss();
  });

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
  const settings = getSettingsStore();
  const offline = offlineNote(getMachinesStore());
  const navViews = new TaskNavViews(tasks, projects, slots);

  const task = $derived(tasks.task(taskId));
  const projectId = $derived(task?.projectId);
  const detail = $derived(tasks.detail(taskId));
  const cards = $derived(detail?.cards ?? []);
  /** The brief: the task's first note card. */
  const briefId = $derived(cards.find((c) => c.kind === 'note')?.id ?? null);
  /** The brief's text when the owner started editing it; null while they don't. */
  let briefBefore: string | null = null;
  /** When the task's first session started; null for a to-do. The brief changes only before. */
  const startedAt = $derived(
    [...(detail?.sessions ?? []), ...tasks.sessionsOf(taskId)].reduce<string | null>(
      (first, s) => (first === null || s.createdAt < first ? s.createdAt : first),
      null,
    ),
  );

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

  /** The task's chats: the feed's, which stay current, over the detail's. */
  const sessions = $derived.by(() => {
    const feed = tasks.sessionsOf(taskId);
    const known = new Set(feed.map((s) => s.id));
    return [...feed, ...(detail?.sessions ?? []).filter((s) => !known.has(s.id))];
  });

  function chatRow(s: FeedAgent): RailChatRow {
    return {
      id: s.id,
      title: s.title,
      state: chatState(s, s.closedAt !== null),
      label: chatStateLabel(s, s.closedAt !== null),
      age: formatAge(now - Date.parse(s.lastActivityAt ?? s.createdAt)),
      current: s.id === shownChat,
    };
  }

  const byActivity = (a: FeedAgent, b: FeedAgent): number =>
    (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt);

  /** A chat's title, or "Agent" for one not known here. */
  function sessionName(id: AgentId): string {
    return sessions.find((s) => s.id === id)?.title ?? agents.get(id)?.title ?? 'Agent';
  }

  function noteView(card: NoteItem): RailNoteView {
    const author = card.sourceSessionId ?? card.data.source?.agentId ?? null;
    const home = homeOf(card);
    // Another task's brief changes on its own page, where its start is known.
    const otherBrief =
      home !== taskId && cardsOfTask(home).find((c) => c.kind === 'note')?.id === card.id;
    return {
      id: card.id,
      text: card.data.text,
      brief: card.id === briefId || otherBrief,
      who: author === null ? 'You' : sessionName(author),
      when: formatAge(now - Date.parse(card.updatedAt)),
      full: devicePrefs.noteFull.includes(card.id),
      color: card.data.color,
      pinned: card.pinned,
      onChat: card.data.onChat === true,
      items: noteItemCount(splitNoteTitle(card.data.text).body),
      edit: card.id === newNoteId,
      locked:
        otherBrief || (card.id === briefId && startedAt !== null && card.createdAt <= startedAt),
    };
  }

  function taskRow({ task: t, depth }: SubTaskRow): RailTaskRow {
    const project = projects.displayOf(t.projectId);
    const shown = tasks.task(t.id) ?? t;
    return {
      id: t.id,
      projectKey: projects.taskKeyOf(t.projectId) ?? '?',
      color: project?.color ?? 'blue',
      path: taskPathOf(t),
      title: shown.title,
      status: tasks.status(shown),
      depth,
      age: formatAge(now - Date.parse(shown.updatedAt)),
    };
  }

  let newNoteId = $state<ItemId | null>(null);

  const subTasks = $derived(
    subTaskRows(taskId, [...(detail?.children ?? []), ...tasks.open.filter((t) => t.parentId)]),
  );

  const split = $derived(splitSubTasks(subTasks));

  const catchupView = $derived.by((): RailCatchupView | null => {
    const catchup = detail?.catchup ?? null;
    const shape = catchupShape(catchup, sessions.length);
    if (shape === 'hidden') return null;
    const ask = tasks.catchupAsk(taskId);
    const error = catchup?.refreshError ?? null;
    const note =
      ask?.state === 'failed'
        ? "Couldn't ask for a refresh. Try again."
        : (error ?? (ask?.state === 'nothing_new' ? 'Nothing new since the last refresh' : null));
    return {
      text: shape === 'text' ? (catchup?.text ?? '') : '',
      updated:
        shape === 'text' && catchup?.updatedAt
          ? formatAge(now - Date.parse(catchup.updatedAt))
          : null,
      refreshing: ask?.state === 'sending' || catchupRefreshing(catchup, now),
      note,
      failed: ask?.state === 'failed' || error !== null,
    };
  });

  /** The picture of an image card in its row; nothing without the project's files. */
  const rowImage = (card: BoardItem): string | undefined =>
    files ? thumbnailUrl(card, { rawUrl: (path) => files.rawUrl(path) }) : undefined;

  const view: ContextRailView = $derived({
    catchup: catchupView,
    newNoteId,
    open: task?.lifecycle === 'open',
    subTasks: split.open.map(taskRow),
    doneSubTasks: split.done.map(taskRow),
    items: railItems(cards)
      .filter(({ card }) => !(card.kind === 'note' && card.pinned))
      .map(({ card, version }) => ({
        id: card.id,
        kind: card.kind,
        title: itemLabel(card).title,
        age: formatAge(now - Date.parse(card.createdAt)),
        version,
        image: rowImage(card),
        color: card.kind === 'note' ? card.data.color : undefined,
      })),
    chats: sessions
      .filter((s) => s.closedAt === null)
      .sort(byActivity)
      .map(chatRow),
    closedChats: sessions
      .filter((s) => s.closedAt !== null)
      .sort(byActivity)
      .map(chatRow),
    loading: detail === undefined,
  });

  /**
   * `MD-58` to a task the rail knows (open here, or a sub-task or dependency of this one): by its
   * key, else by an earlier key it keeps as an alias.
   */
  function linkTask(key: string): TaskId | null {
    const parsed = parseTaskKey(key);
    if (!parsed) return null;
    const known = [...tasks.open, ...(detail?.children ?? [])];
    return (
      (
        known.find(
          (t) =>
            taskPathOf(t) === parsed.path && projects.taskKeyOf(t.projectId) === parsed.projectKey,
        ) ?? known.find((t) => t.aliases.includes(key))
      )?.id ?? null
    );
  }

  const actions: ContextRailActions = {
    onRefreshCatchup: () => {
      tasks.refreshCatchup(taskId);
    },
    linkTask,
    onAddNote: () => {
      const boardId = projectId ? boards.get(projectId).board?.id : undefined;
      const target = boardId ?? cards[0]?.boardId;
      if (!target) return;
      newNoteId = tasks.addNote(taskId, target);
      nav.open({ kind: 'card', cardId: newNoteId });
    },
    onAddSubTask: (title) => {
      if (projectId) tasks.create(projectId, title, '', taskId);
    },
    onOpenChat: (id) => {
      router.navigate(taskChatPath(taskId, id));
    },
    onCloseChat: (id) => {
      // The chat on screen gives way to the task's next open chat; with none, it stays shown.
      const next = id === shownChat ? view.chats.find((c) => c.id !== id) : undefined;
      tasks.closeChat(id);
      if (next) router.navigate(taskChatPath(taskId, next.id));
    },
    onNewChat: () => {
      router.navigate(taskChatPath(taskId, 'new'));
    },
    onOpen: (target) => {
      nav.open(target);
    },
  };

  const noteActions = {
    onNoteText: (id: ItemId, text: string) => {
      if (id === briefId && briefBefore === null) {
        const card = cardOf(id);
        briefBefore = card?.kind === 'note' ? card.data.text : '';
      }
      const card = cardOf(id);
      tasks.editNote(card ? homeOf(card) : taskId, id, text);
    },
    onNoteCommit: (id: ItemId) => {
      tasks.commitNote(id);
      if (newNoteId === id) newNoteId = null;
      if (id !== briefId || briefBefore === null) return;
      // The brief goes once, when the owner is done with it.
      const card = cardOf(id);
      const text = card?.kind === 'note' ? card.data.text : null;
      if (text !== null && text !== briefBefore && startedAt === null) {
        tasks.changeBrief(taskId, text);
      }
      briefBefore = null;
    },
    onNoteFull: (id: ItemId, full: boolean) => {
      devicePrefs.setNoteFull(id, full);
    },
    onNoteColor: (id: ItemId, color: NoteColor) => {
      const card = cardOf(id);
      tasks.setNoteData(card ? homeOf(card) : taskId, id, { color });
    },
    onNotePin: (id: ItemId, pinned: boolean) => {
      const card = cardOf(id);
      tasks.pinCard(card ? homeOf(card) : taskId, id, pinned);
    },
    onNoteChat: (id: ItemId, shown: boolean) => {
      const card = cardOf(id);
      tasks.setNoteData(card ? homeOf(card) : taskId, id, { onChat: shown });
    },
    onNoteLarge: (card: NoteItem) => {
      onLarge(card);
    },
    onNoteDelete: (card: NoteItem) => {
      const title = splitNoteTitle(card.data.text).title;
      tasks.deleteNote(homeOf(card), card, title === null ? 'note' : `“${title}”`);
    },
  };

  /** The task's pinned notes, shown open at the top of the overview, newest first. */
  const pinnedNotes = $derived(
    railItems(cards).flatMap(({ card }) => (card.kind === 'note' && card.pinned ? [card] : [])),
  );

  // A note deleted while open here (or in the large view over it) takes the rail back.
  $effect(() => {
    const target = current;
    if (!largeOpen && target?.kind === 'card' && tasks.deletedHere(target.cardId))
      untrack(() => {
        nav.back();
      });
  });

  /** The pinned note highlighted after the chat's strip led to it. */
  let flashId = $state<ItemId | null>(null);

  $effect(() => {
    const id = focusNote;
    if (id === null || current !== null || !pinnedNotes.some((n) => n.id === id)) return;
    untrack(() => {
      document
        .querySelector(`.pinned-notes [data-note="${id}"]`)
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      flashId = id;
      onFocused?.();
    });
  });

  $effect(() => {
    if (flashId === null) return;
    const timer = setTimeout(() => {
      flashId = null;
    }, 1600);
    return () => {
      clearTimeout(timer);
    };
  });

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
      note: (card) => noteView(card),
      ...noteActions,
      onQuote,
      compact,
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

  /** One of the task's cards, else a loaded card of another task. */
  function cardOf(id: ItemId): BoardItem | undefined {
    return cards.find((c) => c.id === id) ?? tasks.card(id);
  }

  /** The task a card belongs to; this one's when the card does not say. */
  function homeOf(card: BoardItem): TaskId {
    return card.taskId ?? taskId;
  }

  /** The cards of the task `id`: this one's, or another task's once loaded. */
  function cardsOfTask(id: TaskId): readonly BoardItem[] {
    return id === taskId ? cards : (tasks.detail(id)?.cards ?? []);
  }

  /** Where a card of another task lives, for the line over it that opens that task. */
  function homeLine(id: TaskId): { label: string; path: string } {
    const home = tasks.task(id);
    const key = home ? projects.taskKeyOf(home.projectId) : undefined;
    const label = home ? `${key ? `${taskKey(key, home)} ` : ''}${home.title}` : 'another task';
    return { label, path: taskPath(id) };
  }

  // A card of another task opened from the chat: that task's cards load for it.
  $effect(() => {
    const target = current;
    if (target?.kind !== 'card' || target.taskId === undefined || target.taskId === taskId) return;
    const id = target.taskId;
    untrack(() => {
      if (!tasks.detail(id)) void tasks.loadDetail(id).catch(() => undefined);
    });
  });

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
        if (target.path === '') return 'Files';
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

  /** The ⋯ menu of an opened card: a reference to the whole of it. Notes are quoted by text. */
  const contentRows = $derived.by((): MenuRow[] => {
    if (current?.kind !== 'card' || !onQuote) return [];
    const card = cardOf(current.cardId);
    if (!card || card.kind === 'note') return [];
    const source: QuoteSource = { kind: 'resource', id: card.id, title: itemLabel(card).title };
    return [
      {
        id: 'quote',
        label: 'Quote',
        icon: QuoteIcon,
        onSelect: () => {
          onQuote({ source, text: '' });
        },
      },
    ];
  });

  const ref = $derived(task ? navViews.refOfTask(task) : null);
  const pinned = $derived(ref !== null && slots.isPinned(ref));

  /** The project's other open tasks, latest changed first. */
  const mergeCandidates: readonly MergeCandidate[] = $derived.by(() => {
    if (!task) return [];
    const key = projects.taskKeyOf(task.projectId) ?? '?';
    return tasks.open
      .filter((t) => t.projectId === task.projectId && t.id !== taskId && t.number > 0)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .map((t) => ({ id: t.id, key: taskKey(key, t), title: t.title, aliases: t.aliases }));
  });

  /** The Task section: what can be done to the task itself. */
  const taskRows = $derived.by((): MenuRow[] => {
    if (!task) return [];
    const open = task.lifecycle === 'open';
    const todo = tasks.sessionsOf(taskId).length === 0;
    const shown =
      shownChat === null ? undefined : tasks.sessionsOf(taskId).find((s) => s.id === shownChat);
    const rows: MenuRow[] = [];
    if (ref !== null) {
      const at = ref;
      rows.push(
        pinned
          ? {
              id: 'pin',
              label: 'Unpin',
              icon: PinOff,
              onSelect: () => {
                slots.remove(at);
              },
            }
          : {
              id: 'pin',
              label: compact ? 'Pin to home' : 'Pin to the board',
              icon: Pin,
              onSelect: () => {
                slots.pin(at);
              },
            },
      );
    }
    rows.push({ id: 'rename', label: 'Rename', icon: Pencil, submenu: renameForm });
    if (open && startedAt === null) {
      rows.push({
        id: 'brief',
        label: 'Edit brief',
        icon: NotebookPen,
        onSelect: () => {
          if (briefId === null) {
            actions.onAddNote();
            return;
          }
          newNoteId = briefId;
          nav.open({ kind: 'card', cardId: briefId });
        },
      });
    }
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
    if (open && shown?.closedAt === null) {
      const id = shown.id;
      const chat = agents.get(id);
      rows.push({
        id: 'handoff',
        label: 'Hand off',
        icon: ArrowRightLeft,
        disabled:
          (chat
            ? handoffBlocked(chat, agents.outbox.get(id) ?? [])
            : 'Available once the chat has loaded.') ?? undefined,
        onSelect: () => {
          agents.handOff(id);
          // A phone shows the chat again, where the request and its progress show.
          if (compact) nav.back();
        },
      });
      rows.push({
        id: 'pickup',
        label: 'Fresh',
        description: 'Pick up in a new chat',
        icon: MessageSquarePlus,
        disabled:
          (chat
            ? pickupBlocked(chat, agents.outbox.get(id) ?? [])
            : 'Available once the chat has loaded.') ?? undefined,
        onSelect: () => {
          const next = board?.pickUp(id);
          if (!next) return;
          // On a phone this leaves the rail's route, so the new chat shows in its place.
          router.navigate(taskChatPath(taskId, next));
        },
      });
    }
    if (open) {
      rows.push({
        id: 'account',
        label: 'Switch account…',
        icon: UserRoundCog,
        submenu: accountForm,
      });
    }
    if (open) {
      const finish = (outcome: 'done' | 'dropped') => {
        tasks.finish(taskId, outcome, taskKey(projects.taskKeyOf(task.projectId) ?? '?', task));
        onClosed?.();
      };
      rows.push({
        id: 'done',
        label: 'Done',
        icon: CircleCheck,
        onSelect: () => {
          finish('done');
        },
      });
      rows.push({
        id: 'drop',
        label: 'Drop task',
        icon: CircleX,
        onSelect: () => {
          finish('dropped');
        },
      });
    }
    if (open && mergeCandidates.length > 0) {
      rows.push({ id: 'merge', label: 'Merge into…', icon: Merge, submenu: mergeForm });
    }
    if (task.parentId !== null) {
      rows.push({
        id: 'separate',
        label: 'Make it a separate task',
        icon: ArrowUpFromLine,
        onSelect: () => {
          tasks.update(taskId, { parentId: null });
        },
      });
    }
    return rows;
  });

  const agentTitle = senderTitle(agents, tasks, projects);
  const board = $derived(projectId ? boards.get(projectId) : null);
</script>

{#snippet transcript(
  entries: readonly AgentEntry[] | undefined,
  loading: boolean,
  agentId: AgentId,
  focus: string | null = null,
)}
  {#if board}
    <Transcript
      groups={groupTranscript({ entries: entries ?? [] })}
      running={false}
      live={null}
      {loading}
      variant="chat"
      {agentTitle}
      sentChip={(attached: AttachedItem) =>
        sentChipView(board, attached, { rawUrl: (path: string) => files?.rawUrl(path) ?? '' })}
      writtenChip={(written: WrittenItem) =>
        writtenChipView(
          {
            board,
            card: (id: ItemId) => tasks.card(id),
            ownTask: tasks.agent(agentId)?.taskId ?? null,
            imageUrl: (path: string) => files?.rawUrl(path) ?? '',
          },
          written,
        )}
      loadStepEntries={(toolUseId: string) => agents.listStepEntries(agentId, toolUseId)}
      {focus}
    />
  {/if}
{/snippet}

{#snippet content()}
  {#if current?.kind === 'card'}
    {@const card = cardOf(current.cardId)}
    {@const home = card ? homeOf(card) : (current.taskId ?? taskId)}
    {#if home !== taskId}
      {@const line = homeLine(home)}
      <a
        class="home-line"
        href={line.path}
        onclick={(event) => {
          event.preventDefault();
          router.navigate(line.path);
        }}
      >
        In {line.label}
      </a>
    {/if}
    {#if card && cardCtx}
      {@const earlier = earlierVersions(cardsOfTask(home), card.id)}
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
      <p class="notice">
        {tasks.detail(home) ? 'This card is not part of this task.' : 'Loading…'}
      </p>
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
          {onQuote}
        />
      {/key}
    {/if}
  {:else if current?.kind === 'session'}
    {@render transcript(
      agents.entries.get(current.agentId),
      !agents.loaded.has(current.agentId),
      current.agentId,
      current.entryId ?? null,
    )}
  {:else if current?.kind === 'step'}
    {@const entries = stepEntries.get(stepKey(current.agentId, current.toolUseId))}
    {#if entries === 'failed'}
      <p class="notice">Couldn't load this run's steps.</p>
    {:else}
      {@render transcript(entries, entries === undefined, current.agentId)}
    {/if}
  {/if}
{/snippet}

{#snippet renameForm(close: () => void)}
  <TaskRenameForm
    title={task?.title ?? ''}
    onRename={(title: string) => {
      close();
      tasks.update(taskId, { title });
    }}
    onCancel={close}
  />
{/snippet}

{#snippet accountForm(close: () => void)}
  {@const machine = task ? projects.computerOf(task.projectId) : null}
  <TaskAccountSwitchForm
    accounts={settings.pickerAccounts(machine)}
    blocked={offline(machine)}
    handoffAboveTokens={settings.settings.handoffAboveTokens}
    preview={(account: AccountRef | null, above: number) =>
      tasks.previewAccountSwitch(taskId, account, above)}
    onApply={(
      account: AccountRef | null,
      label: string,
      above: number,
      plan: AccountSwitchPlan,
    ) => {
      close();
      tasks.switchAccount(taskId, account, label, above, plan);
    }}
    onCancel={close}
  />
{/snippet}

{#snippet mergeForm(close: () => void)}
  <TaskMergePicker
    sourceKey={task ? taskKey(projects.taskKeyOf(task.projectId) ?? '?', task) : ''}
    candidates={mergeCandidates}
    onMerge={(into: TaskId) => {
      close();
      tasks.merge(taskId, into);
      router.navigate(taskPath(into), { replace: true });
    }}
    onCancel={close}
  />
{/snippet}

{#snippet pinnedNoteList()}
  {#if pinnedNotes.length > 0}
    {@const ctx = noteActions}
    <div class="pinned-notes">
      {#each pinnedNotes as card (card.id)}
        {@const note = noteView(card)}
        <StickyNote
          {note}
          {compact}
          flash={flashId === card.id}
          onTextChange={(text: string) => {
            ctx.onNoteText(card.id, text);
          }}
          onTextCommit={() => {
            ctx.onNoteCommit(card.id);
          }}
          onFull={(full: boolean) => {
            ctx.onNoteFull(card.id, full);
          }}
          onColor={(color: NoteColor) => {
            ctx.onNoteColor(card.id, color);
          }}
          onPin={(pinned: boolean) => {
            ctx.onNotePin(card.id, pinned);
          }}
          onChat={(shown: boolean) => {
            ctx.onNoteChat(card.id, shown);
          }}
          onOpenLarge={() => {
            ctx.onNoteLarge(card);
          }}
          onDelete={note.brief
            ? undefined
            : () => {
                ctx.onNoteDelete(card);
              }}
        />
      {/each}
    </div>
  {/if}
{/snippet}

{#if current?.kind === 'task'}
  <SubTaskRail taskId={current.taskId} onBack={nav.back} {onLarge} {compact} />
{:else}
  <ContextRail
    {view}
    {actions}
    {taskRows}
    pinnedNotes={pinnedNoteList}
    content={current ? content : undefined}
    contentTitle={current ? targetTitle(current) : ''}
    {contentRows}
    {onQuote}
    {quoted}
    onBack={nav.back}
    {compact}
  />
{/if}

<style>
  .pinned-notes {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .home-line {
    flex: none;
    overflow: hidden;
    padding: var(--space-1) var(--space-4);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-accent);
    font-size: var(--text-sm);
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .versions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-4);
    border-bottom: 1px solid var(--color-border);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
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

  .notice {
    margin: var(--space-4);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }
</style>
