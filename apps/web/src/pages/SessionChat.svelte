<script lang="ts">
  import type { AgentId, ItemId, ProjectId, TaskId } from '@modelboard/shared';
  import { untrack, type Snippet } from 'svelte';
  import type { QuoteSink } from '../lib/core/quotes.ts';
  import { SvelteSet } from 'svelte/reactivity';
  import AgentChat from '../components/organisms/AgentChat.svelte';
  import type { TranscriptTaskView } from '../components/types.ts';
  import { writtenTaskIds } from '../lib/core/boardWrites.ts';
  import { itemOpening } from '../lib/core/itemChips.ts';
  import {
    atEntry,
    chatViewPath,
    entryOfSearch,
    taskChatPath,
    taskPath,
  } from '../lib/routing/routes.ts';
  import {
    getAgentsStore,
    getBoardStores,
    getCommandsStore,
    getFilesStores,
    getMachinesStore,
    getProjectsStore,
    getQuoteTargetStore,
    getRouter,
    getSettingsStore,
    getTasksStore,
    getTextDrafts,
    getUploadsStore,
  } from '../lib/state/context.ts';
  import {
    agentChatActions,
    agentChatData,
    offlineNote,
    quoteName,
    quotaSources,
    senderTitle,
  } from './agentChat.ts';
  import { chatFileLinks } from './fileLinks.ts';
  import { agentUploadActions } from './fileUploads.ts';
  import type { WrittenLookup } from './itemChips.ts';

  /**
   * One session's chat in the main column of a task or chat view, over today's stores, under
   * the page's own header.
   */
  interface Props {
    projectId: ProjectId;
    agentId: AgentId;
    /** A task session: approvals through asks, the context rail. */
    task?: TranscriptTaskView | undefined;
    /** Small screens: the composer and menus as on a phone. */
    compact?: boolean;
    /** Right above the message box. */
    aboveComposer?: Snippet | undefined;
  }

  let { projectId, agentId, task, compact = false, aboveComposer }: Props = $props();

  const agents = getAgentsStore();
  const settings = getSettingsStore();
  const machines = getMachinesStore();
  const quotaFrom = quotaSources(machines);
  const offline = offlineNote(machines);
  const commands = getCommandsStore();
  const boards = getBoardStores();
  const uploads = getUploadsStore();
  const router = getRouter();
  const projects = getProjectsStore();
  const drafts = getTextDrafts();
  const quoteTarget = getQuoteTargetStore();

  const tasks = getTasksStore();
  const filesStores = getFilesStores();

  const board = $derived(boards.get(projectId));
  /** The session's task; null in a chat. */
  const ownTask = $derived(tasks.agent(agentId)?.taskId ?? null);

  const written: WrittenLookup = {
    get board() {
      return board;
    },
    card: (id) => tasks.card(id),
    get ownTask() {
      return ownTask;
    },
    imageUrl: (path) => filesStores.get(projectId).rawUrl(path),
  };

  $effect(() => {
    board.ensureLoaded();
  });

  const chat = $derived(
    agentChatData(
      agents,
      settings,
      board,
      commands,
      agentId,
      projectId,
      uploads,
      written,
      () => projects.computerOf(projectId),
      quotaFrom.name,
      offline,
      senderTitle(agents, tasks, projects),
      (agent) => tasks.withAccountSwitches(agent),
      drafts,
      quoteName(agents, tasks, projects),
    ),
  );

  // The chips of a turn's resources read their tasks' resources, also another task's.
  const requested = new SvelteSet<TaskId>();
  $effect(() => {
    const ids = writtenTaskIds(chat.entries);
    untrack(() => {
      for (const id of ids) {
        if (requested.has(id) || tasks.detail(id)) continue;
        requested.add(id);
        void tasks.loadDetail(id).catch(() => undefined);
      }
    });
  });

  /**
   * Opens a resource in the rail beside the chat, whichever task it belongs to; a chat's page has
   * no rail, so there on its task's page (a chat's resources are in the Notes to-do).
   */
  function openItem(itemId: ItemId) {
    const home = tasks.card(itemId)?.taskId ?? board.items.get(itemId)?.taskId ?? null;
    const openInRail = task?.onOpenInRail;
    const opening = itemOpening(itemId, home, ownTask, openInRail !== undefined);
    if (opening?.in === 'rail') openInRail?.(opening.target);
    else if (opening?.in === 'task') {
      router.navigate(`${taskPath(opening.taskId)}?card=${opening.itemId}`);
    }
  }

  /** A new chat (a pickup or a fork): its task's view with it in the middle, else its chat view. */
  function openChat(next: AgentId) {
    const taskId = agents.get(next)?.taskId ?? null;
    router.navigate(taskId === null ? chatViewPath(next) : taskChatPath(taskId, next));
  }

  /**
   * The chat this one was forked from, at the message: a chat's view; in a task, the task's
   * view when it is the live chat there, else the context rail beside this chat.
   */
  function openForkedFrom() {
    const from = agents.get(agentId)?.forkedFrom;
    if (!from) return;
    const original = tasks.agent(from.agentId) ?? agents.get(from.agentId);
    const here = ownTask ?? agents.get(agentId)?.taskId ?? null;
    const taskId = original ? original.taskId : here;
    const openInRail = task?.onOpenInRail;
    if (taskId === null) {
      router.navigate(atEntry(chatViewPath(from.agentId), from.entryId));
    } else if (taskId === here && openInRail && tasks.liveSession(taskId)?.id !== from.agentId) {
      openInRail({ kind: 'session', agentId: from.agentId, entryId: from.entryId });
    } else {
      router.navigate(atEntry(taskChatPath(taskId, from.agentId), from.entryId));
    }
  }

  const actions = $derived(
    agentChatActions(
      agents,
      board,
      commands,
      agentId,
      projectId,
      openItem,
      openChat,
      agentUploadActions(board, agents, uploads, projectId, agentId),
      chatFileLinks(projects, projectId, task?.onOpenInRail),
      () => {
        settings.loadQuotaFrom(quotaFrom.asked());
      },
      openForkedFrom,
      drafts,
    ),
  );

  /** The message the address asks to show (`?entry=`), e.g. from a fork's first line. */
  const focus = $derived(entryOfSearch(router.search));

  let pageVisible = $state(document.visibilityState === 'visible');

  // The chat is on screen: every turn it finishes while the page is shown is seen.
  $effect(() => {
    if (!pageVisible || chat.agent.lastActivityAt === null) return;
    untrack(() => {
      agents.markSeen(agentId);
    });
  });
</script>

<svelte:document
  onvisibilitychange={() => {
    pageVisible = document.visibilityState === 'visible';
  }}
/>

<div class="chat">
  <AgentChat
    {chat}
    {actions}
    variant="fullscreen"
    {compact}
    header={false}
    {task}
    {focus}
    {aboveComposer}
    onQuoteSink={task ? (sink: QuoteSink) => quoteTarget.register(sink) : undefined}
  />
</div>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 720px;
    margin: 0 auto;
  }
</style>
